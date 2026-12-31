ifneq ($(KERNELRELEASE),)
obj-m := akdarwin.o
akdarwin-y := module.o darwin.o
else
KDIR ?= /lib/modules/$(shell uname -r)/build
CFLAGS ?= -O2 -Wall -Wextra -Werror -std=c11
.PHONY: all module clean test-guest
all: client
client: client.c darwin.c darwin.h
	$(CC) $(CFLAGS) -o client client.c darwin.c
build/parcel: parcel.S
	mkdir -p build
ifeq ($(shell uname -s),Darwin)
	clang -arch arm64 -mmacosx-version-min=13 parcel.S -o build/parcel
else
	clang --target=arm64-apple-macos13 -c parcel.S -o build/parcel.o
	ld64.lld -arch arm64 -platform_version macos 13.0 13.0 -e _main -o build/parcel build/parcel.o
endif
test-guest: client build/parcel
	test "$$(python3 run_macho.py build/parcel)" = Darwin
module:
	$(MAKE) -C "$(KDIR)" M="$(CURDIR)" modules
clean:
	$(RM) client build/parcel build/parcel.o
	if [ -f akdarwin.mod ]; then $(MAKE) -C "$(KDIR)" M="$(CURDIR)" clean; fi
endif
