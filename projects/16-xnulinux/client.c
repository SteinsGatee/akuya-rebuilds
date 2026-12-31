// SPDX-License-Identifier: GPL-2.0
#define _DARWIN_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#include "darwin.h"
#include <fcntl.h>
#include <poll.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static int fd = -1;
static struct dw_task task;
static struct dw_frame frame;

static void dispatch(void)
{
    struct timespec now, mono;
    struct dw_host host;

    if (fd >= 0) {
        if (ioctl(fd, DW_TRAP, &frame) < 0) {
            perror("DW_TRAP");
            exit(1);
        }
    } else {
        clock_gettime(CLOCK_REALTIME, &now);
        clock_gettime(CLOCK_MONOTONIC, &mono);
        host = (struct dw_host) {
            .pid = getpid(), .ppid = getppid(), .uid = getuid(), .euid = geteuid(),
            .gid = getgid(), .egid = getegid(), .ncpu = sysconf(_SC_NPROCESSORS_ONLN),
            .page_size = sysconf(_SC_PAGESIZE), .seconds = now.tv_sec,
            .usec = now.tv_nsec / 1000,
            .monotonic_ns = (dw_long)mono.tv_sec * 1000000000ULL + mono.tv_nsec,
        };
        dw_dispatch(&task, &frame, &host);
    }
}

static int frames(void)
{
    size_t n;
    _Static_assert(sizeof(frame) == 1104, "unexpected Darwin frame layout");
    while ((n = fread(&frame, 1, sizeof(frame), stdin)) != 0) {
        if (n != sizeof(frame))
            return 2;
        dispatch();
        if (fwrite(&frame, sizeof(frame), 1, stdout) != 1 || fflush(stdout))
            return 1;
    }
    return ferror(stdin) ? 1 : 0;
}

static dw_long call(int trap, dw_long a, dw_long b, dw_long c, dw_long d, dw_long e)
{
    frame.x16 = trap;
    frame.x[0] = a;
    frame.x[1] = b;
    frame.x[2] = c;
    frame.x[3] = d;
    frame.x[4] = e;
    dispatch();
    return frame.x[0];
}

static dw_long read64(unsigned int offset)
{
    dw_long word;
    memcpy(&word, frame.mem + offset, sizeof(word));
    return word;
}

static dw_word read32(unsigned int offset)
{
    dw_word word;
    memcpy(&word, frame.mem + offset, sizeof(word));
    return word;
}

static dw_word query(dw_word kind, dw_word name, dw_word limit)
{
    dw_word key[] = {kind, name};
    dw_long length = limit;
    memcpy(frame.mem + 8, key, sizeof(key));
    memcpy(frame.mem + 16, &length, sizeof(length));
    return call(202, 8, 2, 24, 16, 0);
}

static dw_word post(dw_word port, dw_word id, const char *text, dw_word disposition)
{
    dw_word length = (dw_word)strlen(text) + 1;
    struct dw_header h = {
        .remote = port, .id = id, .bits = disposition,
        .size = (sizeof(h) + length + 3) & ~3u,
    };
    if (length > DW_MSG_MAX - sizeof(h))
        return 0x10000002;
    memset(frame.mem + 8, 0, h.size);
    memcpy(frame.mem + 8, &h, sizeof(h));
    memcpy(frame.mem + 8 + sizeof(h), text, length);
    return call(-31, 8, 0x11, h.size, 0, 0);
}

static dw_word receive(dw_word port, dw_word limit)
{
    return call(-31, 400, 0x106, 0, limit, port);
}

#define CHECK(condition) do { if (!(condition)) { \
    fprintf(stderr, "line %d: %s\n", __LINE__, #condition); return 1; \
} } while (0)

static int storage_test(void)
{
    dw_word file, copy;
    dw_long address, next;
    memcpy(frame.mem + 8, "note.txt", 9);
    memcpy(frame.mem + 24, "draft.txt", 10);
    memcpy(frame.mem + 56, "paper", 5);
    CHECK(call(5, 8, 0, 0, 0, 0) == 2 && frame.carry);
    file = call(5, 8, 0x202, 0, 0, 0);
    CHECK(file == 3 && !frame.carry);
    CHECK(call(5, 8, 0xa02, 0, 0, 0) == 17 && frame.carry);
    CHECK(call(4, file, 56, 5, 0, 0) == 5 && !frame.carry);
    CHECK(call(199, file, -2, 1, 0, 0) == 3 && !frame.carry);
    copy = call(41, file, 0, 0, 0, 0);
    CHECK(copy == 4);
    CHECK(call(3, copy, 80, 5, 0, 0) == 2 && !memcmp(frame.mem+80,"er",2));
    CHECK(call(199, file, 0, 1, 0, 0) == 5);
    CHECK(call(128, 8, 24, 0, 0, 0) == 0);
    CHECK(call(33, 8, 0, 0, 0, 0) == 2 && frame.carry);
    CHECK(call(33, 24, 0, 0, 0, 0) == 0);
    CHECK(call(10, 24, 0, 0, 0, 0) == 0);
    CHECK(call(201, copy, 8, 0, 0, 0) == 0);
    CHECK(call(199, copy, 0, 0, 0, 0) == 0);
    CHECK(call(3, file, 100, 8, 0, 0) == 8 && !memcmp(frame.mem+100,"paper\0\0",8));
    CHECK(call(201, copy, DW_FILE_MAX + 1, 0, 0, 0) == 27 && frame.carry);
    CHECK(call(201, copy, DW_FILE_MAX, 0, 0, 0) == 0);
    CHECK(call(199, copy, -1, 2, 0, 0) == DW_FILE_MAX-1);
    CHECK(call(3, file, 120, 8, 0, 0) == 1 && frame.mem[120] == 0);
    CHECK(call(4, file, 56, 5, 0, 0) == 27 && frame.carry);
    CHECK(call(6, file, 0, 0, 0, 0) == 0);
    CHECK(call(6, copy, 0, 0, 0, 0) == 0);
    CHECK(call(6, file, 0, 0, 0, 0) == 9 && frame.carry);
    CHECK(call(5, 24, 0, 0, 0, 0) == 2 && frame.carry);
    CHECK(call(-10, DW_TASK, 8, 4096, 1, 0) == 0);
    address = read64(8);
    CHECK(address && frame.mapped_size >= 4096);
    CHECK(call(-10, DW_TASK, 8, 4096, 1, 0) == 0);
    next = read64(8);
    CHECK(next == address + frame.mapped_size);
    CHECK(call(-14, DW_TASK, address, 4096, 1, 1) == 0);
    CHECK(call(-14, DW_TASK, address, 4096, 0, 3) == 2);
    CHECK(call(-12, DW_TASK, address, 4096, 0, 0) == 0);
    CHECK(call(-12, DW_TASK, address, 4096, 0, 0) == 1);
    CHECK(call(-10, DW_TASK, 8, 4096, 1, 0) == 0 && read64(8) == address);
    CHECK(call(-12, DW_TASK, address, 4096, 0, 0) == 0);
    CHECK(call(-12, DW_TASK, next, 4096, 0, 0) == 0);
    puts("ok  in-memory files, shared offsets, unlink, truncation, VM protections and reuse");
    return 0;
}

static int channel_test(void)
{
    char bytes[32];
    int status;
    pid_t child;
    struct pollfd request = {.fd=fd, .events=POLLIN};
    char *shared = mmap(NULL, DW_MEM_SIZE, PROT_READ|PROT_WRITE, MAP_SHARED, fd, 0);
    dw_word port = call(-26,0,0,0,0,0);
    CHECK(shared != MAP_FAILED && port);
    CHECK(poll(&request,1,0)==0);
    child=fork();
    CHECK(child>=0);
    if (!child) {
        const struct timespec delay = {0, 30000000};
        nanosleep(&delay,NULL);
        memcpy(shared,"guest framebuffer",18);
        if (write(fd,"frame",5)!=5 || post(port,17,"ready",20)) _exit(2);
        _exit(0);
    }
    frame.x[5]=2000;
    CHECK(receive(port,264)==0 && read32(420)==17);
    frame.x[5]=0;
    CHECK(waitpid(child,&status,0)==child && WIFEXITED(status) && WEXITSTATUS(status)==0);
    CHECK(poll(&request,1,2000)==1);
    CHECK(read(fd,bytes,sizeof(bytes))==5 && !memcmp(bytes,"frame",5));
    CHECK(!strcmp(shared,"guest framebuffer"));
    CHECK(munmap(shared, DW_MEM_SIZE)==0);
    CHECK(call(-19,DW_TASK,port,1,-1,0)==0);
    puts("ok  cross-process mapped pages, pollable channel and timed Mach receive");
    return 0;
}

static int selftest(void)
{
    dw_word port, other;
    unsigned int i;

    CHECK(storage_test()==0);
    if (fd>=0) CHECK(channel_test()==0);
    CHECK(call(20, 0, 0, 0, 0, 0) == (dw_word)getpid() && !frame.carry);
    CHECK(call(39, 0, 0, 0, 0, 0) == (dw_word)getppid());
    CHECK(call(24, 0, 0, 0, 0, 0) == getuid());
    CHECK(call(25, 0, 0, 0, 0, 0) == geteuid());
    CHECK(call(43, 0, 0, 0, 0, 0) == getegid());
    CHECK(call(47, 0, 0, 0, 0, 0) == getgid());
    CHECK(call(999, 0, 0, 0, 0, 0) == 78 && frame.carry);
    CHECK(call(116, 8, 0, 24, 0, 0) == 0 && !frame.carry);
    CHECK(read64(8) > 0 && read64(16) < 1000000 && read64(24) > 0);
    CHECK(call(116, ~(dw_long)0, 0, 0, 0, 0) == 14 && frame.carry);
    CHECK(call(-89, 8, 0, 0, 0, 0) == 0 && read32(8) == 1 && read32(12) == 1);
    CHECK(query(1, 1, 32) == 0 && strcmp((char *)frame.mem + 24, "Darwin") == 0);
    CHECK(query(1, 1, 2) == 12 && read64(16) == 7 && frame.carry);
    CHECK(query(6, 7, 4) == 0 && read32(24) == (dw_word)sysconf(_SC_PAGESIZE));
    CHECK(query(6, 3, 4) == 0 && read32(24) > 0);
    CHECK(query(6, 44, 4) == 2 && frame.carry);
    CHECK(call(202, 8, 2, 0, 16, 1) == 1 && frame.carry);
    puts("ok  process, clock, sysctl, Darwin carry and errors");

    CHECK(call(-28, 0, 0, 0, 0, 0) == DW_TASK && !frame.carry);
    CHECK(call(-16, DW_TASK, 1, 1023, 0, 0) == 4 && !frame.carry);
    CHECK(call(-16, DW_TASK, 1, 8, 0, 0) == 0);
    port = read32(8);
    CHECK(port != 0);
    CHECK(post(port, 7, "no send right", 19) == 0x1000000a);
    CHECK(call(-21, DW_TASK, port, port, 20, 0) == 0);
    CHECK(receive(port, 264) == 0x10004003);
    for (i = 0; i < DW_DEPTH; i++)
        CHECK(post(port, 100 + i, "parcel", 19) == 0);
    CHECK(post(port, 110, "queue full", 19) == 0x10000004);
    frame.mem[360] = 10;
    CHECK(call(-40, DW_TASK, port, 2, 296, 360) == 0);
    CHECK(read32(308) == DW_DEPTH && read32(312) == DW_DEPTH && read32(320) == 1);
    CHECK(receive(port, 24) == 0x10004004 && read32(404) == 32);
    for (i = 0; i < DW_DEPTH; i++) {
        CHECK(receive(port, 264) == 0);
        CHECK(read32(412) == port && read32(420) == 100 + i);
        CHECK(strcmp((char *)frame.mem + 424, "parcel") == 0);
        CHECK(read32(432) == 0 && read32(436) == 8);
    }
    CHECK(call(-18, DW_TASK, port, 0, 0, 0) == 0);
    CHECK(post(port, 7, "requires right", 19) == 0x1000000a);
    CHECK(post(port, 7, "inline", 20) == 0);
    CHECK(call(-19, DW_TASK, port, 1, -1, 0) == 0);
    CHECK(receive(port, 264) == 0x10004002);
    CHECK(call(-31, 800, 1, 256, 0, 0) == 0x10000002);
    for (i = 0; i < DW_PORTS; i++) {
        other = call(-26, 0, 0, 0, 0, 0);
        CHECK(other && other != port);
        CHECK(receive(other, 264) == 0x10004003);
    }
    CHECK(call(-26, 0, 0, 0, 0, 0) == 0);
    CHECK(call(-16, DW_TASK, 1, 8, 0, 0) == 3);
    puts("ok  Mach rights, FIFO, oversize, backpressure, release, limits");

    if (fd >= 0) {
        int original = fd;
        fd = open("/dev/akdarwin", O_RDWR);
        CHECK(fd >= 0);
        CHECK(receive(other, 264) == 0x10004002);
        close(fd);
        fd = original;
        puts("ok  independent kernel sessions");
    }
    return 0;
}

static int demo(const char *text)
{
    dw_word port;
    if (strlen(text) >= DW_MSG_MAX - sizeof(struct dw_header)) {
        fprintf(stderr, "Maximum message length is 231 bytes\n");
        return 2;
    }
    CHECK(query(1, 1, 32) == 0);
    printf("%s ", (char *)frame.mem + 24);
    CHECK(query(6, 1, 32) == 0);
    printf("%s  pid %u", (char *)frame.mem + 24, (unsigned int)call(20, 0, 0, 0, 0, 0));
    CHECK(query(6, 3, 4) == 0);
    printf("  %u CPUs", read32(24));
    CHECK(query(6, 7, 4) == 0);
    printf("  page %u bytes\n", read32(24));
    port = call(-26, 0, 0, 0, 0, 0);
    CHECK(port != 0 && post(port, 42, text, 20) == 0 && receive(port, 264) == 0);
    printf("port 0x%x  message %u  %s\n", read32(412), read32(420), (char *)frame.mem + 424);
    return 0;
}

int main(int argc, char **argv)
{
    int status;
    int start = 1;
    if (argc > 1 && !strcmp(argv[1], "--device")) {
        fd = open("/dev/akdarwin", O_RDWR);
        if (fd < 0) {
            perror("/dev/akdarwin");
            return 1;
        }
        start++;
    }
    if (argc <= start || !strcmp(argv[start], "demo"))
        status = demo(argc > start + 1 ? argv[start + 1] : "hello from an inline Mach message");
    else if (!strcmp(argv[start], "frames"))
        status = frames();
    else if (!strcmp(argv[start], "selftest"))
        status = selftest();
    else {
        fprintf(stderr, "usage: %s [--device] [demo [text] | selftest | frames]\n", argv[0]);
        status = 2;
    }
    if (fd >= 0)
        close(fd);
    else
        dw_dispose(&task);
    return status;
}
