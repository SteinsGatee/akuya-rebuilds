; Two ELF64 PT_LOAD segments. NASM writes a complete executable, no linker.
bits 64
org 0x400000
scratch equ 0x410000
base:
    db 0x7f, 'ELF', 2, 1, 1, 0
    dq 0
    dw 2, 62
    dd 1
    dq start, 64, 0
    dd 0
    dw 64, 56, 2, 0, 0, 0

    dd 1, 5                     ; read + execute
    dq 0, base, base, text_size, text_size, 0x1000
    dd 1, 6                     ; read + write
    dq 0, scratch, scratch, 0, scratch_end - scratch, 0x1000

start:
    mov edi, prompt
    cmp qword [rsp], 1
    je .run
    mov rdi, [rsp + 16]
.run:
    call decode
    test eax, eax
    jz .bad
    mov edx, eax
    mov esi, output
    mov edi, 1
    mov eax, 1
    syscall
    xor edi, edi
    jmp .exit
.bad:
    mov edx, message_len
    mov esi, message
    mov edi, 2
    mov eax, 1
    syscall
    mov edi, 2
.exit:
    mov eax, 60
    syscall
message: db "Use at most 31 characters from the training alphabet.", 10
message_len equ $ - message

%include "decode.inc"
section .text
text_size equ $ - base
