; QEMU PC BIOS, booted as a raw hard disk. First sector reads 64 more sectors.
bits 16
org 0x7c00
scratch equ 0x20000
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7c00
    cld
    sti
    mov ah, 0x42
    mov si, packet
    int 0x13
    jc .halt
    cli

    ; Identity-map the first 2 MiB via one large page.
    xor ax, ax
    mov es, ax
    mov di, 0x1000
    mov cx, 0x1800
    rep stosw
    mov dword [0x1000], 0x2003
    mov dword [0x2000], 0x3003
    mov dword [0x3000], 0x0083

    lgdt [descriptor]
    mov eax, cr4
    or eax, (1 << 5) | (1 << 9) | (1 << 10)  ; PAE, OSFXSR, OSXMMEXCPT
    mov cr4, eax
    mov eax, 0x1000
    mov cr3, eax
    mov ecx, 0xc0000080
    rdmsr
    or eax, 1 << 8                 ; EFER.LME
    wrmsr
    mov eax, cr0
    and eax, ~12                   ; clear EM and TS
    or eax, 0x80000003             ; PG, MP, PE
    mov cr0, eax
    jmp 0x08:long_mode
.halt:
    cli
    hlt
    jmp .halt
align 8
gdt:
    dq 0, 0x00af9a000000ffff, 0x00cf92000000ffff
descriptor:
    dw 3*8 - 1
    dd gdt
align 4
packet:
    db 16, 0
    dw 64
    dw 0x7e00, 0
    dq 1
times 510 - ($ - $$) db 0
dw 0xaa55

bits 64
long_mode:
    mov ax, 0x10
    mov ss, ax
    mov ds, ax
    mov es, ax
    mov esp, 0x7000
    mov edi, prompt
    call decode
    mov ecx, eax
    mov esi, output
    mov edi, 0xb8000
    mov ah, 0x0b
.show:
    lodsb
    out 0xe9, al                   ; QEMU debug console
    stosw                          ; VGA text mode
    loop .show
    mov al, 0x10
    out 0xf4, al                   ; optional isa-debug-exit device
.stop:
    hlt
    jmp .stop

%include "decode.inc"
section .text
times 65*512 - ($ - $$) db 0
