export async function negotiate(socket, codec, withAudio, setStream, fail) {
  const peer = new RTCPeerConnection({ iceServers: [] })
  peer.ontrack = (e) => setStream(e.streams[0])
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed') fail('实时通道未连通，请检查网络或选择 JPEG。')
  }
  try {
    const video = peer.addTransceiver('video', { direction: 'recvonly' })
    const codecs = RTCRtpReceiver.getCapabilities('video').codecs.filter(
      (c) => c.mimeType.toLowerCase() === 'video/' + codec.toLowerCase(),
    )
    if (!codecs.length) throw Error('这个浏览器不支持 ' + codec)
    video.setCodecPreferences(codecs)
    if (withAudio) peer.addTransceiver('audio', { direction: 'recvonly' })
    await peer.setLocalDescription(await peer.createOffer())
    if (peer.iceGatheringState !== 'complete') {
      await new Promise((resolve) => {
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === 'complete') resolve()
        }
      })
    }
    socket.send(JSON.stringify({ kind: 'offer', sdp: peer.localDescription.sdp }))
    return peer
  } catch (error) {
    peer.close()
    throw error
  }
}
