// Map one guest page, write a short sentence, reduce permission, print, release.
.text
.globl _main
.p2align 2
_main:
    sub sp, sp, #32
    stp x19, x20, [sp, #16]
    mov x16, #-28
    svc #0x80
    mov x19, x0
    mov x1, sp
    str xzr, [x1]
    mov x2, #4096
    mov x3, #1
    mov x16, #-10
    svc #0x80
    cbnz w0, Lfailed
    ldr x20, [sp]
    adr x8, Lhello
    ldr x9, [x8]
    str x9, [x20]
    mov x0, x19
    mov x1, x20
    mov x2, #4096
    mov x3, #0
    mov x4, #1
    mov x16, #-14
    svc #0x80
    cbnz w0, Lfailed
    mov x0, #1
    mov x1, x20
    mov x2, #8
    mov x16, #4
    svc #0x80
    cmp x0, #8
    b.ne Lfailed
    mov x0, x19
    mov x1, x20
    mov x2, #4096
    mov x16, #-12
    svc #0x80
    b Ldone
Lfailed:
    mov w0, #1
Ldone:
    ldp x19, x20, [sp, #16]
    add sp, sp, #32
    ret
.p2align 3
Lhello:
    .ascii "VM page\n"
