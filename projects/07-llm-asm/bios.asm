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
    call choose_prefix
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
; Read the initial prefix in real mode, while BIOS keyboard and timer services
; are available. The deadline applies only until a valid character is typed.
choose_prefix:
    mov ax, 3
    int 0x10
    mov si, invitation
    call print
    mov si, prompt
    call print
    mov si, new_line
    call print
    xor si, si
    xor ah, ah
    int 0x1a
    mov [started], dx
.poll:
    mov ah, 1
    int 0x16
    jnz .key
    xor ah, ah
    int 0x1a
    sub dx, [started]
    cmp dx, 91                     ; 18.2 BIOS ticks per second
    jae .done
    hlt
    jmp .poll
.key:
    xor ah, ah
    int 0x16
    cmp al, 13
    je .done
    cmp al, 8
    je .erase
    cmp si, 31
    jae .key
    mov di, alphabet + 1            ; zero is the end token
    mov cx, prompt - alphabet - 1
    repne scasb
    jne .invalid
    mov [typed + si], al
    inc si
    call put
    jmp .key
.erase:
    test si, si
    jz .key
    dec si
    mov byte [typed + si], 0
    mov al, 8
    call put
    mov al, ' '
    call put
    mov al, 8
    call put
    jmp .key
.invalid:
    test si, si
    jz .poll
    jmp .key
.done:
    mov si, new_line
print:
    lodsb
    test al, al
    jz .end
    call put
    jmp print
.end:
    ret
put:
    out 0xe9, al
    mov ah, 0x0e
    mov bx, 7
    int 0x10
    ret
invitation: db 'Type within 5s, Enter to run. Default: ', 0
new_line: db 13, 10, 0
started: dw 0
typed: times 32 db 0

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
default abs
long_mode:
    mov ax, 0x10
    mov ss, ax
    mov ds, ax
    mov es, ax
    mov esp, 0x7000
    mov edi, prompt
    cmp byte [typed], 0
    je .generate
    mov edi, typed
.generate:
    call decode
    mov ecx, eax
    mov esi, output
    mov edi, 0xb8000 + 2*160
    mov ah, 0x0b
.show:
    lodsb
    out 0xe9, al                   ; QEMU debug console
    cmp al, 10
    je .skip
    stosw                          ; VGA text mode
.skip:
    loop .show
    mov al, 0x10
    out 0xf4, al                   ; optional isa-debug-exit device
.stop:
    hlt
    jmp .stop

%include "decode.inc"
section .text
times 65*512 - ($ - $$) db 0
