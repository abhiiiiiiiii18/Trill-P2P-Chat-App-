package com.trill.p2p

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class TrillP2pModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), LifecycleEventListener {

  companion object {
    private const val TAG = "TrillP2p"
    private const val SERVICE_TYPE = "_trill._tcp."
    private const val CONNECT_TIMEOUT_MS = 5000
    private const val SO_TIMEOUT_MS = 5000

    private const val EVENT_PEERS_CHANGED = "TrillP2p:peersChanged"
    private const val EVENT_MESSAGE_RECEIVED = "TrillP2p:messageReceived"
    private const val EVENT_MESSAGE_STATUS = "TrillP2p:messageStatus"
    private const val EVENT_ERROR = "TrillP2p:error"
  }

  data class DiscoveredPeer(
    val id: String,
    val name: String,
    val host: String,
    val port: Int,
    val serviceName: String,
    val status: String = "online",
  )

  private val nsdManager: NsdManager? by lazy {
    reactContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
  }

  private val wifiManager: WifiManager? by lazy {
    reactContext.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
  }

  private var multicastLock: WifiManager.MulticastLock? = null
  private var serverSocket: ServerSocket? = null
  private var serverExecutor: ExecutorService? = null
  private var sendExecutor: ExecutorService? = null

  private val isRunning = AtomicBoolean(false)
  private val isDiscovering = AtomicBoolean(false)
  private val isRegistered = AtomicBoolean(false)
  private val isResolving = AtomicBoolean(false)

  private var localPeerId: String = ""
  private var localDeviceName: String = "Trill Device"
  private var registeredServiceName: String = ""
  private var listeningPort: Int = 0
  private var wantDiscoverable: Boolean = true

  private val peers = ConcurrentHashMap<String, DiscoveredPeer>()
  private val serviceNameToPeerId = ConcurrentHashMap<String, String>()
  private val resolveQueue = ConcurrentLinkedQueue<NsdServiceInfo>()

  private var registrationListener: NsdManager.RegistrationListener? = null
  private var discoveryListener: NsdManager.DiscoveryListener? = null
  private var pendingReRegister = false

  init {
    reactContext.addLifecycleEventListener(this)
  }

  override fun getName(): String = "TrillP2p"

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun start(peerId: String, deviceName: String, discoverable: Boolean, promise: Promise) {
    try {
      localPeerId = peerId.ifBlank { "peer-${System.currentTimeMillis()}" }
      localDeviceName = deviceName.ifBlank { "Trill Device" }
      wantDiscoverable = discoverable

      if (isRunning.get()) {
        if (wantDiscoverable && !isRegistered.get()) {
          registerNsdService()
        } else if (!wantDiscoverable && isRegistered.get()) {
          unregisterNsdService()
        }
        val result = Arguments.createMap().apply {
          putInt("port", listeningPort)
          putString("host", getLocalIpv4Address() ?: "")
        }
        promise.resolve(result)
        return
      }

      serverExecutor = Executors.newCachedThreadPool()
      sendExecutor = Executors.newCachedThreadPool()

      val socket = ServerSocket(0)
      socket.reuseAddress = true
      serverSocket = socket
      listeningPort = socket.localPort
      isRunning.set(true)

      acquireMulticastLock()
      startAcceptLoop(socket)
      startNsdDiscovery()

      if (wantDiscoverable) {
        registerNsdService()
      }

      val result = Arguments.createMap().apply {
        putInt("port", listeningPort)
        putString("host", getLocalIpv4Address() ?: "")
      }
      promise.resolve(result)
    } catch (e: Exception) {
      Log.e(TAG, "Failed to start TrillP2p", e)
      stopInternal()
      promise.reject("START_FAILED", e.message, e)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    stopInternal()
    promise.resolve(null)
  }

  @ReactMethod
  fun setDiscoverable(discoverable: Boolean, promise: Promise) {
    wantDiscoverable = discoverable
    if (!isRunning.get()) {
      promise.resolve(null)
      return
    }
    if (discoverable) {
      if (!isRegistered.get()) {
        registerNsdService()
      }
    } else {
      unregisterNsdService()
    }
    promise.resolve(null)
  }

  @ReactMethod
  fun updateDeviceName(deviceName: String, promise: Promise) {
    localDeviceName = deviceName.ifBlank { "Trill Device" }
    if (isRunning.get() && wantDiscoverable) {
      if (isRegistered.get() && registrationListener != null) {
        pendingReRegister = true
        unregisterNsdService()
      } else {
        registerNsdService()
      }
    }
    promise.resolve(null)
  }

  @ReactMethod
  fun refreshDiscovery(promise: Promise) {
    if (!isRunning.get()) {
      promise.resolve(null)
      return
    }
    stopNsdDiscovery()
    peers.clear()
    serviceNameToPeerId.clear()
    resolveQueue.clear()
    isResolving.set(false)
    emitPeersChanged()
    startNsdDiscovery()
    promise.resolve(null)
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    val map = Arguments.createMap().apply {
      putBoolean("running", isRunning.get())
      putBoolean("discoverable", wantDiscoverable && isRegistered.get())
      putInt("port", listeningPort)
      putString("localIp", getLocalIpv4Address() ?: "")
      putInt("peerCount", peers.size)
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun sendMessage(
    peerId: String,
    msgId: String,
    text: String,
    timestamp: Double,
    fallbackHost: String?,
    fallbackPort: Int,
    promise: Promise,
  ) {
    val peer = peers[peerId]
    val host = peer?.host?.takeIf { it.isNotBlank() } ?: fallbackHost?.takeIf { it.isNotBlank() }
    val port = if (peer != null && peer.port > 0) peer.port else fallbackPort

    if (host == null || port <= 0) {
      promise.reject("PEER_UNREACHABLE", "Peer $peerId has no reachable address on this network")
      return
    }

    val executor = sendExecutor
    if (!isRunning.get() || executor == null) {
      promise.reject("NOT_RUNNING", "P2P service is not running")
      return
    }

    executor.execute {
      try {
        val payload = JSONObject().apply {
          put("type", "msg")
          put("msgId", msgId)
          put("id", localPeerId)
          put("name", localDeviceName)
          put("port", listeningPort)
          put("text", text)
          put("timestamp", timestamp.toLong())
        }.toString()

        val delivered = sendPacketAndAwaitAck(host, port, payload, msgId)
        if (delivered) {
          emitMessageStatus(peerId, msgId, "delivered")
        }
        promise.resolve(if (delivered) "delivered" else "sent")
      } catch (e: Exception) {
        Log.w(TAG, "Failed sending message $msgId to $peerId ($host:$port)", e)
        promise.reject("SEND_FAILED", e.message ?: "Failed to send message", e)
      }
    }
  }

  @ReactMethod
  fun sendAck(
    peerId: String,
    msgId: String,
    status: String,
    fallbackHost: String?,
    fallbackPort: Int,
    promise: Promise,
  ) {
    val peer = peers[peerId]
    val host = peer?.host?.takeIf { it.isNotBlank() } ?: fallbackHost?.takeIf { it.isNotBlank() }
    val port = if (peer != null && peer.port > 0) peer.port else fallbackPort

    if (host == null || port <= 0) {
      promise.resolve(false)
      return
    }

    val executor = sendExecutor
    if (!isRunning.get() || executor == null) {
      promise.resolve(false)
      return
    }

    executor.execute {
      try {
        val payload = JSONObject().apply {
          put("type", "ack")
          put("msgId", msgId)
          put("status", status)
          put("id", localPeerId)
        }.toString()

        Socket().use { socket ->
          socket.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
          val writer = BufferedWriter(OutputStreamWriter(socket.getOutputStream(), Charsets.UTF_8))
          writer.write(payload)
          writer.newLine()
          writer.flush()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        Log.d(TAG, "Failed sending ack $msgId to $peerId", e)
        promise.resolve(false)
      }
    }
  }

  private fun sendPacketAndAwaitAck(
    host: String,
    port: Int,
    payload: String,
    expectedMsgId: String,
  ): Boolean {
    Socket().use { socket ->
      socket.soTimeout = SO_TIMEOUT_MS
      socket.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
      val writer = BufferedWriter(OutputStreamWriter(socket.getOutputStream(), Charsets.UTF_8))
      val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))

      writer.write(payload)
      writer.newLine()
      writer.flush()

      val responseLine = try {
        reader.readLine()
      } catch (_: Exception) {
        null
      }

      if (!responseLine.isNullOrBlank()) {
        val json = JSONObject(responseLine)
        if (json.optString("type") == "ack" && json.optString("msgId") == expectedMsgId) {
          return json.optString("status") == "delivered"
        }
      }
      return false
    }
  }

  private fun startAcceptLoop(server: ServerSocket) {
    serverExecutor?.execute {
      while (isRunning.get() && !server.isClosed) {
        try {
          val client = server.accept()
          serverExecutor?.execute { handleIncomingClient(client) }
        } catch (e: Exception) {
          if (isRunning.get()) {
            Log.w(TAG, "Accept error", e)
          }
        }
      }
    }
  }

  private fun handleIncomingClient(client: Socket) {
    client.use { socket ->
      try {
        socket.soTimeout = 10000
        val remoteIp = socket.inetAddress?.hostAddress ?: ""
        val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
        val writer = BufferedWriter(OutputStreamWriter(socket.getOutputStream(), Charsets.UTF_8))

        while (isRunning.get()) {
          val line = reader.readLine() ?: break
          if (line.isBlank()) continue
          val json = JSONObject(line)
          when (json.optString("type")) {
            "msg" -> {
              val senderId = json.optString("id")
              val senderName = json.optString("name", "Nearby Peer")
              val senderPort = json.optInt("port", 0)
              val msgId = json.optString("msgId")
              val text = json.optString("text")
              val timestamp = json.optLong("timestamp", System.currentTimeMillis())

              if (senderId.isNotBlank() && senderId != localPeerId) {
                if (remoteIp.isNotBlank() && senderPort > 0 && !peers.containsKey(senderId)) {
                  peers[senderId] = DiscoveredPeer(
                    id = senderId,
                    name = senderName,
                    host = remoteIp,
                    port = senderPort,
                    serviceName = senderId,
                    status = "online",
                  )
                  emitPeersChanged()
                }

                val ack = JSONObject().apply {
                  put("type", "ack")
                  put("msgId", msgId)
                  put("status", "delivered")
                  put("id", localPeerId)
                }.toString()
                writer.write(ack)
                writer.newLine()
                writer.flush()

                emitMessageReceived(
                  peerId = senderId,
                  peerName = senderName,
                  host = remoteIp,
                  port = senderPort,
                  msgId = msgId,
                  text = text,
                  timestamp = timestamp,
                )
              }
            }
            "ack" -> {
              val senderId = json.optString("id")
              val msgId = json.optString("msgId")
              val status = json.optString("status", "delivered")
              if (senderId.isNotBlank() && msgId.isNotBlank()) {
                emitMessageStatus(senderId, msgId, status)
              }
            }
          }
        }
      } catch (e: Exception) {
        Log.d(TAG, "Client connection closed: ${e.message}")
      }
    }
  }

  private fun registerNsdService() {
    val manager = nsdManager ?: return
    if (listeningPort <= 0) return

    val shortId = localPeerId.takeLast(6).ifBlank { "node" }
    val safeName = localDeviceName
      .replace(Regex("[^A-Za-z0-9 _-]"), "")
      .trim()
      .take(20)
      .ifBlank { "Trill" }
    val serviceName = "$safeName-$shortId"

    val serviceInfo = NsdServiceInfo().apply {
      this.serviceName = serviceName
      this.serviceType = SERVICE_TYPE
      this.port = listeningPort
      setAttribute("id", localPeerId)
      setAttribute("name", localDeviceName.take(40))
      setAttribute("v", "1")
    }

    val listener = object : NsdManager.RegistrationListener {
      override fun onServiceRegistered(info: NsdServiceInfo) {
        registeredServiceName = info.serviceName
        isRegistered.set(true)
        Log.d(TAG, "NSD registered: ${info.serviceName} on port $listeningPort")
      }

      override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
        isRegistered.set(false)
        Log.w(TAG, "NSD registration failed: $errorCode")
        emitError("mDNS registration failed (code $errorCode)")
      }

      override fun onServiceUnregistered(info: NsdServiceInfo) {
        isRegistered.set(false)
        registeredServiceName = ""
        if (pendingReRegister && isRunning.get() && wantDiscoverable) {
          pendingReRegister = false
          registerNsdService()
        }
      }

      override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) {
        isRegistered.set(false)
        if (pendingReRegister && isRunning.get() && wantDiscoverable) {
          pendingReRegister = false
          registerNsdService()
        }
      }
    }

    registrationListener = listener
    try {
      manager.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener)
    } catch (e: Exception) {
      Log.w(TAG, "registerService threw", e)
    }
  }

  private fun unregisterNsdService() {
    val listener = registrationListener ?: return
    registrationListener = null
    isRegistered.set(false)
    try {
      nsdManager?.unregisterService(listener)
    } catch (e: Exception) {
      Log.d(TAG, "unregisterService ignored: ${e.message}")
    }
  }

  private fun startNsdDiscovery() {
    val manager = nsdManager ?: return
    if (isDiscovering.get()) return

    val listener = object : NsdManager.DiscoveryListener {
      override fun onDiscoveryStarted(regType: String) {
        isDiscovering.set(true)
        Log.d(TAG, "NSD discovery started for $regType")
      }

      override fun onServiceFound(serviceInfo: NsdServiceInfo) {
        if (!serviceInfo.serviceType.contains("_trill")) return
        if (serviceInfo.serviceName == registeredServiceName && registeredServiceName.isNotBlank()) {
          return
        }
        enqueueResolve(serviceInfo)
      }

      override fun onServiceLost(serviceInfo: NsdServiceInfo) {
        val peerId = serviceNameToPeerId.remove(serviceInfo.serviceName)
        if (peerId != null && peers.remove(peerId) != null) {
          emitPeersChanged()
        }
      }

      override fun onDiscoveryStopped(serviceType: String) {
        isDiscovering.set(false)
      }

      override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
        isDiscovering.set(false)
        Log.w(TAG, "NSD start discovery failed: $errorCode")
        emitError("mDNS discovery failed (code $errorCode)")
      }

      override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
        isDiscovering.set(false)
      }
    }

    discoveryListener = listener
    try {
      manager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
    } catch (e: Exception) {
      Log.w(TAG, "discoverServices threw", e)
    }
  }

  private fun stopNsdDiscovery() {
    val listener = discoveryListener ?: return
    discoveryListener = null
    isDiscovering.set(false)
    try {
      nsdManager?.stopServiceDiscovery(listener)
    } catch (e: Exception) {
      Log.d(TAG, "stopServiceDiscovery ignored: ${e.message}")
    }
  }

  private fun enqueueResolve(serviceInfo: NsdServiceInfo) {
    resolveQueue.add(serviceInfo)
    processNextResolve()
  }

  @Suppress("DEPRECATION")
  private fun processNextResolve() {
    if (!isRunning.get()) return
    if (!isResolving.compareAndSet(false, true)) return

    val next = resolveQueue.poll()
    if (next == null) {
      isResolving.set(false)
      return
    }

    val manager = nsdManager
    if (manager == null) {
      isResolving.set(false)
      return
    }

    val resolveListener = object : NsdManager.ResolveListener {
      override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
        Log.d(TAG, "Resolve failed for ${serviceInfo.serviceName}: $errorCode")
        isResolving.set(false)
        processNextResolve()
      }

      override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
        try {
          handleResolvedService(serviceInfo)
        } finally {
          isResolving.set(false)
          processNextResolve()
        }
      }
    }

    try {
      manager.resolveService(next, resolveListener)
    } catch (e: Exception) {
      Log.d(TAG, "resolveService threw: ${e.message}")
      isResolving.set(false)
      processNextResolve()
    }
  }

  @Suppress("DEPRECATION")
  private fun handleResolvedService(serviceInfo: NsdServiceInfo) {
    val attrs = serviceInfo.attributes
    val peerId = attrs["id"]?.toString(Charsets.UTF_8)?.takeIf { it.isNotBlank() }
      ?: serviceInfo.serviceName
    if (peerId == localPeerId) return

    val peerName = attrs["name"]?.toString(Charsets.UTF_8)?.takeIf { it.isNotBlank() }
      ?: serviceInfo.serviceName

    val hostAddress = pickBestHostAddress(serviceInfo) ?: return
    val port = serviceInfo.port
    if (port <= 0) return

    serviceNameToPeerId[serviceInfo.serviceName] = peerId
    peers[peerId] = DiscoveredPeer(
      id = peerId,
      name = peerName,
      host = hostAddress,
      port = port,
      serviceName = serviceInfo.serviceName,
      status = "online",
    )
    emitPeersChanged()
  }

  @Suppress("DEPRECATION")
  private fun pickBestHostAddress(serviceInfo: NsdServiceInfo): String? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val hostList = serviceInfo.hostAddresses
      val ipv4 = hostList.firstOrNull { it is Inet4Address && !it.isLoopbackAddress }
      if (ipv4 != null) return ipv4.hostAddress
      val anyAddr = hostList.firstOrNull { !it.isLoopbackAddress }
      if (anyAddr != null) return anyAddr.hostAddress
    }
    return serviceInfo.host?.hostAddress
  }

  private fun getLocalIpv4Address(): String? {
    return try {
      val interfaces = Collections.list(NetworkInterface.getNetworkInterfaces())
      for (intf in interfaces) {
        if (!intf.isUp || intf.isLoopback) continue
        val addrs = Collections.list(intf.inetAddresses)
        for (addr in addrs) {
          if (!addr.isLoopbackAddress && addr is Inet4Address) {
            return addr.hostAddress
          }
        }
      }
      null
    } catch (_: Exception) {
      null
    }
  }

  private fun acquireMulticastLock() {
    try {
      if (multicastLock == null) {
        multicastLock = wifiManager?.createMulticastLock("TrillMdnsLock")?.apply {
          setReferenceCounted(false)
        }
      }
      if (multicastLock?.isHeld == false) {
        multicastLock?.acquire()
      }
    } catch (e: Exception) {
      Log.w(TAG, "Failed to acquire multicast lock", e)
    }
  }

  private fun releaseMulticastLock() {
    try {
      if (multicastLock?.isHeld == true) {
        multicastLock?.release()
      }
    } catch (e: Exception) {
      Log.d(TAG, "Failed to release multicast lock: ${e.message}")
    }
  }

  private fun stopInternal() {
    isRunning.set(false)
    unregisterNsdService()
    stopNsdDiscovery()
    resolveQueue.clear()
    isResolving.set(false)
    peers.clear()
    serviceNameToPeerId.clear()

    try {
      serverSocket?.close()
    } catch (_: Exception) {
    }
    serverSocket = null
    listeningPort = 0

    serverExecutor?.shutdownNow()
    serverExecutor = null
    sendExecutor?.shutdownNow()
    sendExecutor = null

    releaseMulticastLock()
    emitPeersChanged()
  }

  private fun emitPeersChanged() {
    val list = Arguments.createArray()
    peers.values.sortedBy { it.name.lowercase() }.forEach { peer ->
      val map = Arguments.createMap().apply {
        putString("id", peer.id)
        putString("name", peer.name)
        putString("host", peer.host)
        putInt("port", peer.port)
        putString("status", peer.status)
      }
      list.pushMap(map)
    }
    val payload = Arguments.createMap().apply {
      putArray("peers", list)
    }
    sendEvent(EVENT_PEERS_CHANGED, payload)
  }

  private fun emitMessageReceived(
    peerId: String,
    peerName: String,
    host: String,
    port: Int,
    msgId: String,
    text: String,
    timestamp: Long,
  ) {
    val payload = Arguments.createMap().apply {
      putString("peerId", peerId)
      putString("peerName", peerName)
      putString("host", host)
      putInt("port", port)
      putString("id", msgId)
      putString("text", text)
      putDouble("timestamp", timestamp.toDouble())
    }
    sendEvent(EVENT_MESSAGE_RECEIVED, payload)
  }

  private fun emitMessageStatus(peerId: String, msgId: String, status: String) {
    val payload = Arguments.createMap().apply {
      putString("peerId", peerId)
      putString("msgId", msgId)
      putString("status", status)
    }
    sendEvent(EVENT_MESSAGE_STATUS, payload)
  }

  private fun emitError(message: String) {
    val payload = Arguments.createMap().apply {
      putString("message", message)
    }
    sendEvent(EVENT_ERROR, payload)
  }

  private fun sendEvent(eventName: String, params: WritableMap) {
    if (!reactContext.hasActiveReactInstance()) return
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(eventName, params)
  }

  override fun onHostResume() {
    if (isRunning.get() && multicastLock?.isHeld == false) {
      acquireMulticastLock()
    }
  }

  override fun onHostPause() {
    // Keep socket active in foreground transitions
  }

  override fun onHostDestroy() {
    stopInternal()
  }
}
