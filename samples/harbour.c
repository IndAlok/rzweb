// SPDX-License-Identifier: LGPL-3.0-only
// harbour: which lights are on in a given second. the sample program of the start page, built by build.sh.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct light {
  const char *name;
  unsigned char flashes; // in one period
  unsigned char period;  // seconds
  unsigned short height; // metres
};

static const struct light lights[] = {
  { "north pier", 2, 10, 18 },
  { "grey island", 1, 5, 41 },
  { "mill point", 4, 20, 33 },
  { "old harbour", 3, 15, 12 },
  { "long sands", 6, 30, 27 },
};
enum { count = sizeof lights / sizeof *lights };

static const char *const colours[] = { "white", "red", "green" };

// each letter is mixed with its place, so the text is nowhere in the file.
static const unsigned char sealed[] = {
  0x2e, 0x09, 0x0d, 0x4f, 0x1d, 0x18, 0xe1, 0xfb, 0xf7, 0xeb, 0x80, 0xc8,
  0xc8, 0x95, 0xc8, 0xab, 0xaf, 0xf1, 0xb4, 0xbe, 0x95, 0x99, 0xd4, 0x97,
  0x63, 0x64, 0x60, 0x37, 0x6d, 0x44, 0x55, 0x40, 0x1a, 0x26, 0x27, 0x20,
  0x32, 0x7d, 0x0a, 0x02, 0x15, 0x11, 0xf4
};

static const char *unseal(void) {
  static char text[sizeof sealed + 1];
  for (size_t i = 0; i < sizeof sealed; i++)
    text[i] = (char)(sealed[i] ^ (0x5a + 7 * i));
  return text;
}

static int shines(const struct light *light, unsigned long second) {
  unsigned long at = second % light->period;
  return at % 2 == 0 && at / 2 < light->flashes;
}

static const struct light *find_light(const char *name) {
  for (int i = 0; i < count; i++)
    if (!strcmp(lights[i].name, name)) return &lights[i];
  return NULL;
}

static void print_light(const struct light *light, unsigned long second) {
  const char *colour = colours[(light - lights) % 3];
  printf("%-12s %3u m  %s\n", light->name, light->height, shines(light, second) ? colour : "dark");
}

// nothing calls this one.
void test_lamps(void) {
  for (size_t i = 0; i < sizeof colours / sizeof *colours; i++)
    printf("testing the %s lamp\n", colours[i]);
}

int main(int argc, char **argv) {
  unsigned long second = argc > 1 ? strtoul(argv[1], NULL, 10) : 0;
  if (second == 1887) return puts(unseal()) < 0;
  if (argc > 2) {
    const struct light *light = find_light(argv[2]);
    if (!light) return fprintf(stderr, "no light is called %s\n", argv[2]), 1;
    print_light(light, second);
    return 0;
  }
  for (int i = 0; i < count; i++) print_light(&lights[i], second);
  return 0;
}
