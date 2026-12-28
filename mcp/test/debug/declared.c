// gcc -g -c -fcf-protection=none -fno-asynchronous-unwind-tables -ffile-prefix-map=$PWD=. declared.c
// types of the system that are only declared, like the tm of <string> in c++.
struct tm; struct timeval; struct sigaction; struct _IO_FILE; struct NSString; struct _SYSTEMTIME; union sigval;
struct tm *when;
struct timeval *since;
struct sigaction *on;
struct _IO_FILE *file;
struct NSString *text;
struct _SYSTEMTIME *start;
union sigval *value;
int main(void) { return when != 0; }
