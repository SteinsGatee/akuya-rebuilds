import socket

with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as channel:
    channel.bind(("127.0.0.1", 10240))
    print("在本机 10240 端口等候 GPS 报文，按 Ctrl+C 结束")
    while True:
        print(channel.recv(1024).decode("ascii"), end="", flush=True)
