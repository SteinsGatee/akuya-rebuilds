; Multiboot 1 flat kernel. QEMU places the original GGUF in its own module.
; Only the two emulated debug ports and VGA text RAM receive output.
bits 32
org 0x100000
MAGIC equ 0x1badb002
FLAGS equ 0x10003
header:
    dd MAGIC, FLAGS, -(MAGIC+FLAGS)
    dd header, $$, image_end, image_end, start
start:
    cli
    cld
    cmp eax, 0x2badb002
    jne .halt
    mov ebp, ebx                    ; multiboot_info address
    mov edi, 0x20000
    xor eax, eax
    mov ecx, 0x6000/4
    rep stosd
    mov dword [0x20000], 0x21003
    ; Four page directories, each maps 1 GiB with 512 large pages.
%assign i 0
%rep 4
    mov dword [0x21000 + i*8], 0x22003 + i*4096
%assign i i + 1
%endrep
    mov eax, 0x83
    xor ecx, ecx
.pages:
    mov [0x22000 + ecx*8], eax
    add eax, 0x200000
    inc ecx
    cmp ecx, 2048
    jne .pages
    lgdt [descriptor]
    mov eax, cr4
    or eax, (1<<5) | (1<<9) | (1<<10)
    mov cr4, eax
    mov eax, 0x20000
    mov cr3, eax
    mov ecx, 0xc0000080
    rdmsr
    or eax, 1<<8
    wrmsr
    mov eax, cr0
    and eax, ~12
    or eax, 0x80000003
    mov cr0, eax
    jmp 0x08:long_mode
.halt:
    hlt
    jmp .halt

align 8
gdt:
    dq 0, 0x00af9a000000ffff, 0x00cf92000000ffff
descriptor:
    dw 3*8 - 1
    dd gdt
mxcsr: dd 0x1f80

bits 64
default rel
long_mode:
    mov ax, 0x10
    mov ss, ax
    mov ds, ax
    mov es, ax
    mov esp, 0x80000
    fninit
    ldmxcsr [mxcsr]
    mov edi, ebp
    mov eax, 0x101000
    call rax
.stop:
    hlt
    jmp .stop

times 4096-($-$$) db 0
incbin "build/freestanding.bin"
image_end:
