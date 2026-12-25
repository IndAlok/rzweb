#!/bin/sh
# builds the sample program of the start page. its bytes are part of the repository, commit them with the source.
cd "$(dirname "$0")" || exit
exec "${CC:-cc}" -std=c11 -Wall -Wextra -O1 -fno-inline -fno-ident -fcf-protection=none -fno-stack-protector -no-pie \
  -Wl,--build-id=none -o harbour.elf harbour.c
