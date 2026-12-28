// The few C library pieces idc uses, for running it inside a web page.
#ifndef IDC_WEB_LIBC
#define IDC_WEB_LIBC
typedef __SIZE_TYPE__ size_t;
#define NULL ((void *)0)
#define EOF (-1)
typedef struct { int fd; const char *text; int length, position; } FILE;
extern FILE *const stdout, *const stderr;
int fprintf(FILE *, const char *, ...);
int fscanf(FILE *, const char *, ...);
int fgetc(FILE *);
int ungetc(int, FILE *);
FILE *fopen(const char *, const char *);
int fclose(FILE *);
void *malloc(size_t);
void *realloc(void *, size_t);
_Noreturn void exit(int);
int strcmp(const char *, const char *);
int isdigit(int);
int isalpha(int);
#endif
