/* Real macOS CLI: turn CRLF and lone CR into LF. Does not assume UTF-8,
   NUL termination or that a CRLF pair falls inside one read. */
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

static int flush_bytes(int fd, const char *bytes, size_t count)
{
    while (count) {
        ssize_t n = write(fd, bytes, count);
        if (n <= 0) return 1;
        bytes += n;
        count -= (size_t)n;
    }
    return 0;
}

int main(int argc, char **argv)
{
    char buffer[768], output[768];
    int after_cr = 0, bytes_in = 0, bytes_out = 0;
    if (argc != 3) return 2;
    int src = open(argv[1], O_RDONLY);
    if (src < 0) return 3;
    int dst = open(argv[2], O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (dst < 0) return 4;
    for (;;) {
        ssize_t n = read(src, buffer, sizeof(buffer));
        if (n < 0) return 5;
        if (!n) break;
        bytes_in += (int)n;
        size_t used = 0;
        for (ssize_t i=0; i<n; i++) {
            char c = buffer[i];
            if (!(c=='\n' && after_cr))
                output[used++] = c=='\r' ? '\n' : c;
            after_cr = c=='\r';
        }
        if (flush_bytes(dst, output, used)) return 6;
        bytes_out += (int)used;
    }
    if (close(src) || close(dst)) return 7;
    printf("input=%d output=%d\n", bytes_in, bytes_out);
    return 0;
}
