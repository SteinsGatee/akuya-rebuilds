// Standalone Darwin ARM64 Mach-O. Query the kernel name, send it through a
// Mach port, and print the received bytes via the guest's standard output.
.text
.globl _main
.p2align 2
_main:
    sub sp, sp, #128
    // sysctl({CTL_KERN, KERN_OSTYPE}, 2, message.body, &length, NULL, 0)
    mov w8, #1
    stp w8, w8, [sp, #0]
    mov x8, #16
    str x8, [sp, #8]
    mov x0, sp
    mov x1, #2
    add x2, sp, #40
    add x3, sp, #8
    mov x4, #0
    mov x5, #0
    mov x16, #202
    svc #0x80
    b.cs Lerror

    mov x16, #-26                    // mach_reply_port
    svc #0x80
    cbz w0, Lerror
    mov w4, w0

    mov w8, #20                     // MAKE_SEND
    mov w9, #32                     // 24-byte header plus 8-byte body
    stp w8, w9, [sp, #16]
    stp w4, wzr, [sp, #24]
    mov w8, #42
    stp wzr, w8, [sp, #32]
    mov w8, #10
    strb w8, [sp, #46]              // Darwin + LF

    add x0, sp, #16
    mov x1, #0x113                  // send + receive; zero timeout
    mov x2, #32
    mov x3, #64
    mov x5, #0
    mov x6, #0
    mov x16, #-31                   // mach_msg_trap
    svc #0x80
    cbnz w0, Lerror
    ldr w8, [sp, #28]               // destination is now the local right
    cmp w8, w4
    b.ne Lerror

    mov x0, #1
    add x1, sp, #40
    mov x2, #7
    mov x16, #4                     // write
    svc #0x80
    cmp x0, #7
    b.ne Lerror
    mov w0, #0
    b Lreturn
Lerror:
    mov w0, #1
Lreturn:
    add sp, sp, #128
    ret
