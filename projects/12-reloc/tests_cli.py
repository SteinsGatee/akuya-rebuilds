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

def generated(*args):
    raw = subprocess.check_output([sys.argv[1],*args,'--rate','1000'])
    restored = subprocess.check_output([sys.argv[1],'--decode'],input=raw)
    return ET.fromstring(restored).findall('.//{*}trkpt')

fixed = generated('--point','31.24,121.49,8','--seconds','3')
assert len(fixed) == 4
assert all(abs(float(p.get('lon'))-121.49)<0.000001 for p in fixed)
east = generated('--point','0,0,4','--seconds','3','--heading','90','--speed','5')
assert len(east)==4 and float(east[-1].get('lon')) > 0.00013
back = ET.fromstring(subprocess.check_output(cmd+['--speed','5','--return','2','--gpx'])).findall('.//{*}trkpt')
assert abs(float(back[0].get('lat'))-float(back[-1].get('lat'))) < 1e-8
assert len(back)>9
partial = ET.fromstring(subprocess.check_output(cmd+['--speed','1','--distance','3','--gpx'])).findall('.//{*}trkpt')
assert len(partial)==4
print('CLI stationary, heading, NMEA decode, return laps and distance limits verified')
