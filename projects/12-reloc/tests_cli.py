"""Exercise actual UDP delivery and the Xcode waypoint output."""
import socket
import subprocess
import sys
import xml.etree.ElementTree as ET

cmd = [sys.argv[1], "examples/walk.gpx"]
gpx = ET.fromstring(subprocess.check_output(cmd + ["--xcode"]))
assert len(gpx.findall("{*}wpt")) == 4
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
    receiver.bind(("127.0.0.1", 0))
    receiver.settimeout(3)
    subprocess.run(cmd + ["--udp", str(receiver.getsockname()[1]), "--rate", "100"], check=True)
    frames = [receiver.recv(512).decode() for _ in range(11)]
assert all(f.startswith("$GPRMC") and "\r\n$GPGGA," in f for f in frames)
assert frames[5].split(",")[7] == "0.00"
assert frames[-1].startswith("$GPRMC,090005.00")
print("11 timed fixes delivered through localhost, 4 Xcode waypoints verified")
