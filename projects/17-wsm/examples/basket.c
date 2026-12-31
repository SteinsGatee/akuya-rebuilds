#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Small macOS program with code, a rebased pointer and libSystem imports. */
static const char *volatile unit = "points";

int main(int argc, char **argv)
{
    int sum = 0;
    if (argc < 2) {
        puts("Pass a list of quantities.");
        return 2;
    }
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "stop"))
            break;
        sum += atoi(argv[i]);
    }
    printf("%d %s\n", sum, unit);
    return 0;
}
