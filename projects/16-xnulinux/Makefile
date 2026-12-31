ifneq ($(KERNELRELEASE),)
obj-m := akdarwin.o
akdarwin-y := module.o darwin.o
else
KDIR ?= /lib/modules/$(shell uname -r)/build
CFLAGS ?= -O2 -Wall -Wextra -Werror -std=c11
.PHONY: all module clean test-guest
all: client
client: client.c darwin.c darwin.h services.inc
	$(CC) $(CFLAGS) -o client client.c darwin.c
build/%: %.S
	mkdir -p build
ifeq ($(shell uname -s),Darwin)
	clang -arch arm64 -mmacosx-version-min=13 $< -o $@
else
	clang --target=arm64-apple-macos13 -c $< -o $@.o
	ld64.lld -arch arm64 -platform_version macos 13.0 13.0 -e _main -o $@ $@.o
endif
ifeq ($(shell uname -s),Darwin)
build/notebook build/normalize: build/%: %.c
	mkdir -p build
	clang -arch arm64 -mmacosx-version-min=13 -O2 -fno-builtin -fno-stack-protector $< -o $@
test-guest: build/notebook build/normalize
endif
test-guest: client build/parcel build/memory
	test "$$(python3 run_macho.py build/parcel)" = Darwin
	test "$$(python3 run_macho.py build/memory)" = "VM page"
ifeq ($(shell uname -s),Darwin)
	test "$$(python3 run_macho.py build/notebook paper)" = "note: paper"
	python3 test_files.py
	sh test_gui.sh
endif
module:
	$(MAKE) -C "$(KDIR)" M="$(CURDIR)" modules
clean:
	$(RM) client build/parcel build/parcel.o build/memory build/memory.o build/notebook build/normalize
	if [ -f akdarwin.mod ]; then $(MAKE) -C "$(KDIR)" M="$(CURDIR)" clean; fi
endif
