// SPDX-License-Identifier: GPL-2.0
/* Windows host for the same darwin.c dispatcher, using binary stdio.
   No host filesystem functions are passed to the guest. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <io.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include "darwin.h"

int main(int argc, char **argv)
{
    static struct dw_task task;
    struct dw_frame frame;
    SYSTEM_INFO system;
    size_t n;
    int status = 0;
    _Static_assert(sizeof(frame) == 1104, "unexpected frame layout");
    if (argc != 2 || strcmp(argv[1],"frames")) {
        fprintf(stderr, "usage: client.exe frames\n");
        return 2;
    }
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    GetSystemInfo(&system);
    while ((n = fread(&frame, 1, sizeof(frame), stdin)) != 0) {
        if (n != sizeof(frame)) { status=2; break; }
        FILETIME now;
        ULARGE_INTEGER ts;
        GetSystemTimeAsFileTime(&now);
        ts.LowPart=now.dwLowDateTime;
        ts.HighPart=now.dwHighDateTime;
        dw_long ticks=ts.QuadPart-116444736000000000ULL;
        struct dw_host host = {
            .pid = GetCurrentProcessId(),
            .page_size = system.dwPageSize,
            .ncpu = system.dwNumberOfProcessors,
            .seconds = ticks/10000000,
            .usec = (ticks%10000000)/10,
            .monotonic_ns = GetTickCount64()*1000000ULL,
        };
        dw_dispatch(&task,&frame,&host);
        if (fwrite(&frame,sizeof(frame),1,stdout)!=1 || fflush(stdout)) { status=1;break; }
    }
    dw_dispose(&task);
    return ferror(stdin) ? 1 : status;
}
