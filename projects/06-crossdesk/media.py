"""WebRTC tracks for an explicitly approved local session."""

import asyncio
import time
from fractions import Fraction

from aiortc import (
    AudioStreamTrack,
    RTCConfiguration,
    RTCPeerConnection,
    RTCSessionDescription,
    VideoStreamTrack,
)
from av import AudioFrame, VideoFrame
from PIL import Image


class ScreenTrack(VideoStreamTrack):
    def __init__(self, session):
        super().__init__()
        self.session = session
        self.start = time.monotonic()
        self.last = self.start
        self.blank = Image.new("RGB", (640, 360), "#132923")

    async def recv(self):
        s = self.session
        await asyncio.sleep(max(0, self.last + 1 / s.fps - time.monotonic()))
        self.last = time.monotonic()
        image = self.blank if s.paused else s.desk.image()
        limit = {50: 960, 78: 1600, 92: 2560}[s.quality]
        image.thumbnail((limit, limit), Image.Resampling.BILINEAR)
        frame = VideoFrame.from_image(image)
        frame.pts = round((self.last - self.start) * 90000)
        frame.time_base = Fraction(1, 90000)
        return frame


class SystemAudio(AudioStreamTrack):
    """Only the named PulseAudio *output monitor*. Never default to microphone."""

    def __init__(self, session):
        super().__init__()
        self.session = session
        self.process = None
        self.start = time.monotonic()
        self.count = 0
        self.previous = 0

    async def recv(self):
        s = self.session
        if s.paused:
            await self.suspend()
            await asyncio.sleep(0.02)
            data = bytes(3840)
        elif s.room.demo:
            await asyncio.sleep(max(0, self.start + self.count / 48000 - time.monotonic()))
            data = bytearray(3840)
            if s.desk.clicks != self.previous:
                self.previous = s.desk.clicks
                # A short, non-musical click for the loopback audio test.
                data[:96] = b"\x00\x12\x00\x12" * 24
        else:
            if self.process is None:
                self.process = await asyncio.create_subprocess_exec(
                    "ffmpeg",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "pulse",
                    "-i",
                    s.room.monitor,
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    "-f",
                    "s16le",
                    "pipe:1",
                    stdout=asyncio.subprocess.PIPE,
                )
            data = await self.process.stdout.readexactly(3840)
        frame = AudioFrame(format="s16", layout="stereo", samples=960)
        frame.planes[0].update(bytes(3840) if s.paused else bytes(data))
        frame.pts = self.count
        frame.time_base = Fraction(1, 48000)
        frame.sample_rate = 48000
        self.count += 960
        return frame

    async def shutdown(self):
        self.stop()
        await self.suspend()

    async def suspend(self):
        process, self.process = self.process, None
        if process is not None and process.returncode is None:
            process.terminate()
            await process.communicate()


class Link:
    def __init__(self, session):
        self.conn = RTCPeerConnection(RTCConfiguration(iceServers=[]))
        self.video = ScreenTrack(session)
        self.audio = SystemAudio(session) if session.room.monitor else None

    async def accept(self, offer):
        await self.conn.setRemoteDescription(RTCSessionDescription(sdp=offer, type="offer"))
        self.conn.addTrack(self.video)
        if self.audio:
            self.conn.addTrack(self.audio)
        await self.conn.setLocalDescription(await self.conn.createAnswer())
        return self.conn.localDescription.sdp

    async def close(self):
        await self.conn.close()
        self.video.stop()
        if self.audio:
            await self.audio.shutdown()
