# Paperpipe · 两台电脑传一条数据流

把标准输入加密传给指定的另一台电脑，直接送到它的标准输出。基于 Tailscale 的 WireGuard 和 gVisor，在进程里临时搭起两端的 TCP 网络。双方交换公钥后，可用 UDP 直连或通过同一个 DERP 中继传输，无需管理员权限、Tailscale 账号或协调服务器。

## 在本机试一次

用 Go 1.27.3+。在本目录创建两个身份，私钥文件仅本机使用，已有文件会拒绝覆盖。

```sh
go build -o paperpipe .
./paperpipe keygen a.key > a.pub
./paperpipe keygen b.key > b.pub
./paperpipe receive -key a.key -peer "$(cat b.pub)" -from 127.0.0.1:4849 > received.txt
```

等第一处显示 `listening on UDP 4848`，在另一个终端进入同一目录。

```sh
printf '见字如面。\n' | ./paperpipe send -key b.key -peer "$(cat a.pub)" -to 127.0.0.1:4848
cat received.txt
```

也可用 `< movie.mp4` 输入文件。接收端写入成功后才发回字节数，发送方核对无误才返回成功。传输中断时重定向文件可能不完整，请检查两端退出状态。首次尝试建议先重定向到新文件。

## 换成两台电脑

A 和 B 在各自电脑上生成一对密钥，通过可信渠道交换 **.pub** 文件。A 的 `-from` 指向 B 的 IP 和发送端口，B 的 `-to` 指向 A 的 IP 和接收端口。接收默认 4848，发送默认 4849，通过 `-port` 更换本机 UDP 端口。端口必须双向可达。每次只接收一个连接。

## 两台电脑无法直连时

选择自己有权使用的 HTTPS DERP 服务，将下面两条指令中的示例地址换成同一个服务器地址。A 和 B 都向服务器发起出站连接。两条命令分别在 A 和 B 上执行，先启动接收端。

```sh
./paperpipe receive -key a.key -peer "$(cat b.pub)" -relay https://relay.example.org/derp > received.txt
printf '从另一片网络送来的信。\n' | ./paperpipe send -key b.key -peer "$(cat a.pub)" -relay https://relay.example.org/derp
```

[tailcat](https://github.com/tailscale/tailcat) 启发了这个工具。本实现自定义分帧、确认协议和内存网卡。两端的虚拟 IP 只存在于程序内。WireGuard 负责传输保护，中继按公钥转发数据包。连接方式由双方事先选定，不做自动打洞或线路切换，不与原工具互通。

用 `sh test.sh` 验证两进程传输、同机临时 DERP 中继、未配对密钥、空流、截断及 4 MiB 数据流。测试还需要 Python 3。
