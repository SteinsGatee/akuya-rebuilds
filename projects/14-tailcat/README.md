# Paperpipe · 两端同意后，传一段话或一个目录

两端各运行一条命令。程序使用 Tailscale 的 WireGuard、DERP 和进程内 gVisor 网络栈，无需管理员权限或 Tailscale 账号。默认只监听本机回环地址。第一次可在同一台电脑上开两个终端。

## 先传一句话

安装 Go 1.27.3 以上版本。第一个终端执行以下命令。

```sh
go build -o paperpipe .
./paperpipe listen
```

把打印的 `pp1_` 开头地址复制给另一端。第二个终端把下方的 `ADDRESS` 换成实际地址。

```sh
printf '见字如面。\n' | ./paperpipe dial ADDRESS
```

第一端收到文字后，双方都退出。接收端确认字节数，输出数据写到标准输出，连接信息写到标准错误。每次重新监听都会生成新地址。Windows 可用 `go build -o paperpipe.exe .`，在 PowerShell 里调用 `.\paperpipe.exe`。

**地址含一次性授权信息，请私下传递。** 默认有效五分钟，只能建立一个连接。`-ttl 2m` 可缩短时间。用 `./paperpipe inspect ADDRESS` 离线核对服务、公钥、失效时间和连接方式，不会发起连接。命令行参数可能留在历史中，也可用 `-address-file ticket.invite` 写入一个新文件，另一边用 `@ticket.invite` 代替地址。

## 配对、公钥和二维码

```sh
./paperpipe keygen a.key > a.pub
./paperpipe keygen b.key > b.pub
./paperpipe pub a.key
```

真实使用时在两台电脑上各自生成身份，只交换 `.pub` 文件。下面的第一端只接受 B 的公钥，B 也会在拨号前核对 A。每次仍会生成新的预共享密钥。

```sh
# A
./paperpipe chat -key a.key -allow "$(cat b.pub)" -qr -qr-file ticket.png
# B
./paperpipe chat -key b.key -allow "$(cat a.pub)" ADDRESS
```

`-qr` 在终端显示二维码，`-qr-file` 另存 512 像素的 PNG。扫码得到与文字相同的地址。密钥、邀请文件和二维码都拒绝覆盖现有文件。私钥和二维码不要提交或公开。聊天时双方都可以连续发消息，输入结束后仍能收取反向数据。两边都结束输入后正常退出。

## 文件和目录

地址末尾的冒号表示远端，所有选项放在文件名和地址前面。先创建接收目录。每次传输都会在目标下建立新的私有子目录，避免覆盖已有内容。接收端打印最终保存路径。

| 需求 | 第一端 | 第二端 |
| --- | --- | --- |
| 投递一个文件 | `paperpipe recv inbox` | `paperpipe cp -progress report.pdf ADDRESS:` |
| 投递整个目录 | `paperpipe recv -max-bytes 104857600 inbox` | `paperpipe cp -progress photos ADDRESS:` |
| 只读提供指定目录 | `paperpipe offer -progress photos` | `paperpipe cp -progress ADDRESS: inbox` |

仅发送命令明确选择的文件或目录，保留空文件、空目录和 Unicode 文件名。使用 Go 的 `os.Root` 限定访问范围，不传软链接、设备和父目录路径。接收端先核对文件清单与大小，再写数据。普通中断会清理未完成的本次目录。单次清单上限 4 MiB，`-max-bytes` 按总文件字节数限制接收量，默认不额外限制。

## 从回环切到两台电脑

- **UDP 直连**。第一端用 `./paperpipe listen -bind 192.168.1.10:0`，IP 换成本机实际且允许共享的地址。端口 0 表示系统分配。第二端仍然运行 `./paperpipe dial ADDRESS`。不接受通配地址。
- **只走中继**。第一端使用 `./paperpipe listen -relay https://relay.example.org/derp`，换成双方有权使用的 HTTPS DERP。地址中携带中继信息。第二端先用 `inspect` 核对来源，再连接。
- **从 DERP 切换到直连**。两边都要显式给出本地 UDP 地址。例如 A 运行 `./paperpipe chat -relay https://relay.example.org/derp -bind 192.168.1.10:0`，B 运行 `./paperpipe chat -bind 192.168.1.20:0 ADDRESS`。双方先通过中继建好 WireGuard 通道，再在通道中交换各自指定的一个地址和随机挑战。双向检测成功后，当前连接改用直接 UDP。任一端没有选择直连或未确认对端时，保留中继。

不枚举局域网，不配置系统路由，不开放本机端口映射。没有 STUN 或公网自动寻址，隔着不兼容的 NAT 时使用授权中继。跨网传输前请确认地址来自预期联系人。

## 测试线路

```sh
# 第一端只接受本次测试
./paperpipe serve ping
# 第二端
./paperpipe ping -count 8 ADDRESS
```

吞吐量另开一次连接。下面每个方向同时发送 8 MiB。只测上传时去掉 `-bidir`，只测下载时换成 `-reverse`。

```sh
./paperpipe serve perf
./paperpipe perf -bytes 8388608 -bidir -json ADDRESS
```

先量往返延迟，再量有效数据传输速率。JSON 含采样次数、最小/平均/最大毫秒数、双向字节和 Mbit/s。吞吐量测试只在确认直连时执行，服务端默认每方向上限 64 MiB，可用 `serve -max-bytes N perf` 调整。

## 从 Go 调用

[可执行示例](pipe/example_test.go) 用一对独立身份在内存里传递一次性邀请，并在真正的回环 UDP 连接上双向收发。运行 `go test -run ExampleListen -v ./pipe` 可以看到测试结果。

```go
import "github.com/SteinsGatee/akuya-rebuilds/projects/14-tailcat/pipe"

// 在接收方启动，发送方拿到 listener.Address() 后自行调用 pipe.Dial。
listener, err := pipe.Listen(ctx, pipe.Drop, pipe.Options{})
if err != nil { return err }
defer listener.Close()
showPrivately(listener.Address())
session, err := listener.Accept(ctx)
if err != nil { return err }
defer session.Close()
saved, err := pipe.ReceiveFiles(session, "inbox", 100<<20, nil)
```

`Session` 实现 `net.Conn`，由调用者关闭。`Path()` 显示 `udp`、`derp` 或 `derp->udp`。`SentPackets()` 分别报告直接和中继发送的 WireGuard 数据报数，不含配对与探测包。`pipe.Options.Allow` 可固定对方公钥，`Bind` 选择自己的 UDP 端点。对端只能使用事先约好的服务类型。

## 保留原来的固定端点方式

两个端口均需双向可达。用现有身份时，以下命令无需一次性邀请。

```sh
./paperpipe receive -key a.key -peer "$(cat b.pub)" -from 127.0.0.1:4849 > received.txt
printf '保留原来的脚本。\n' | ./paperpipe send -key b.key -peer "$(cat a.pub)" -to 127.0.0.1:4848
```

也可以在两条旧命令上分别将 `-from` 和 `-to` 换成指向同一服务的 `-relay https://relay.example.org/derp`。重定向标准输出时，请自行选一个新文件名。

## 本机传输与验证

回环直连时，发送端没有物理链路帮它控制发送节奏。为减少短时间涌入本地 UDP 接收队列的数据，进程内的 TCP 发送缓冲区在这种情况下限制为 64 KiB。不同机器和中继仍使用原有的窗口调整。

单独复核可执行 `go test -count=24 -timeout=180s -run '^TestTwoPeers$' ./pipe`。每轮在同一对节点上先后传输空流、4 字节、16 KiB 和 4 MiB，再验证不匹配的身份无法接入。每次传输的时限仍为 12 秒。

在没有外部网卡的 Linux 虚拟机里，用普通用户权限测试，将来宾的 UDP 接收缓冲区上限设为 64 KiB。ARM64 上对照的 10 轮中，旧版的内核接收队列溢出计数增加 2,188，改动后的 10 轮没有新增溢出。x86-64 上另做 6 轮，也未新增溢出。数据取自各组运行前后的 `/proc/net/snmp` 中 `RcvbufErrors` 的差值。这是本机压力测试，不能用来估计外网丢包率。

## 对照与验证

运行 `sh test.sh`，需要 Go 和 Python 3。想检查并发可再执行 `go test -race ./pipe`。测试使用本地回环、临时身份、独立进程以及带临时受信证书的本地 HTTPS DERP，无需公共中继。

| [原版 Tailcat](https://github.com/tailscale/tailcat/tree/755f707760abe40c9f273aa3c11736d2c7ce9f3f) | 新增实现 | 实际检查 | 仍有差距 |
| --- | --- | --- | --- |
| 简短地址、持久身份和二维码 | CBOR 编码的一次性邀请、可固定公钥、终端与 PNG 二维码 | 拒绝未配对身份、过期、重复和服务不符的邀请，二维码解码后与原地址一致 | 自有 `pp1_` 协议，不与 `tc` 地址互通 |
| DERP 与直连 | 先走 DERP，双端确认单个 UDP 候选后切换 | 本地 TLS DERP 的纯中继和升级两种路径，按实际发送的数据报数核对 | 没有公共中继目录、自动 NAT 穿透或断线换路 |
| 管道与 Go 库 | 单向流、全双工、回执、可取消的 Listen/Accept/Dial | 不同进程传输、连续双向字节比对、4 MiB 流与公开 Go 示例 | 单次邀请只有一个 TCP 流 |
| 文件收发 | 只写投递、只读清单、选择文件或子目录、进度与限额 | 空目录、Unicode、既有文件保护、拒绝越界与中断清理 | 自定义文件协议，无法与 SFTP 互通或远程编辑 |
| 测量 | 往返延迟、上传、反向、双向速率和 JSON | 本机双向各 1 MiB 并核对双方统计 | 测量前置 RTT，未覆盖 UDP 丢包、并行流和负载中延迟 |
| 其他网络服务 | 只提供上表明确授权的端到端操作 | 验证不同服务无法相互冒用 | 不提供远程命令、SSH 服务、代理、出口节点或通用端口转发 |

所用接口包括 [Tailscale 密钥类型](https://pkg.go.dev/tailscale.com/types/key)、[WireGuard](https://github.com/tailscale/wireguard-go)、[Go 目录边界](https://pkg.go.dev/os#Root) 和 [QR 编码器](https://pkg.go.dev/github.com/skip2/go-qrcode)。
