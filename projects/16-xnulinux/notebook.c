/* A conventional Mac CLI compiled against libSystem. The Darwin bridge maps
   these calls to an ephemeral per-session file store. */
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    const char *text = argc > 1 ? argv[1] : "hello guest";
    size_t n = strlen(text);
    char saved[256];
    if (n >= sizeof(saved)) return 2;
    int file = open("/guest/note", O_CREAT | O_TRUNC | O_RDWR, 0600);
    if (file < 0 || write(file, text, n) != (ssize_t)n || fsync(file)) return 3;
    if (close(file) || rename("/guest/note", "/guest/sent")) return 4;
    file = open("/guest/sent", O_RDONLY);
    if (file < 0 || unlink("/guest/sent")) return 5;
    if (read(file, saved, n) != (ssize_t)n || close(file)) return 6;
    saved[n] = 0;
    printf("note: %s\n", saved);
    return 0;
}
