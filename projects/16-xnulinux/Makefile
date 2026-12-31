ifneq ($(KERNELRELEASE),)
obj-m := akdarwin.o
akdarwin-y := module.o darwin.o
else
KDIR ?= /lib/modules/$(shell uname -r)/build
CFLAGS ?= -O2 -Wall -Wextra -Werror -std=c11
.PHONY: all module clean
all: client
client: client.c darwin.c darwin.h
	$(CC) $(CFLAGS) -o client client.c darwin.c
module:
	$(MAKE) -C "$(KDIR)" M="$(CURDIR)" modules
clean:
	$(RM) client
	if [ -f akdarwin.mod ]; then $(MAKE) -C "$(KDIR)" M="$(CURDIR)" clean; fi
endif
