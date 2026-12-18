#ifndef DSH_APPLE_SPEECH_CORE_H
#define DSH_APPLE_SPEECH_CORE_H

#include <stddef.h>
#include <stdint.h>

#define APPLE_SPEECH_API_VERSION 1

#ifdef __cplusplus
extern "C" {
#endif

/* Status codes returned by the Swift core. 0 is success; the others map to
 * the plugin's APPLE_SPEECH_* error codes through apple_speech_status_code. */
enum {
  APPLE_SPEECH_OK = 0,
  APPLE_SPEECH_UNSUPPORTED_OS = 1,
  APPLE_SPEECH_LOCALE_UNAVAILABLE = 2,
  APPLE_SPEECH_TIMEOUT = 3,
  APPLE_SPEECH_FAILED = 4
};

int32_t apple_speech_describe(int32_t *out_api_version, char **out_os_version, char **out_os_build);
void apple_speech_free(void *pointer);

int32_t apple_speech_recognizer_create(const char *locale, void **out_handle, char **out_error);
int32_t apple_speech_recognizer_open(void *handle, char **out_error);
int32_t apple_speech_recognizer_transcribe(void *handle, const float *samples, size_t sample_count,
                                           const char *language, int32_t timeout_ms,
                                           void **out_transcript, char **out_error);
int32_t apple_speech_recognizer_close(void *handle, char **out_error);
void apple_speech_recognizer_destroy(void *handle);

const char *apple_speech_transcript_text(void *transcript);
double apple_speech_transcript_confidence(void *transcript);
int32_t apple_speech_transcript_run_count(void *transcript);
const char *apple_speech_transcript_run_text(void *transcript, int32_t index);
int32_t apple_speech_transcript_run_start_ms(void *transcript, int32_t index);
int32_t apple_speech_transcript_run_end_ms(void *transcript, int32_t index);
void apple_speech_transcript_free(void *transcript);

const char *apple_speech_status_code(int32_t status);

#ifdef __cplusplus
}
#endif

#endif
