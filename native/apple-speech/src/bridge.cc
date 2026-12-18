// Node-API bridge for the Apple Speech Swift core.
//
// The JS surface is:
//   const addon = require("./apple-speech.node");
//   addon.describe() -> { apiVersion, osVersion, osBuild }
//   const recognizer = new addon.Recognizer(locale);
//   await recognizer.open();
//   await recognizer.transcribe(float32Samples, { language?, timeoutMs? });
//   await recognizer.close(); // idempotent
//
// Every blocking Speech framework call executes on a libuv worker thread and
// is serialized per recognizer through a queue owned by the JS thread. The
// native core reserves exactly one locale per recognizer in open() and
// releases it in close() or when the handle is finalized.

#include <node_api.h>

#include <cmath>
#include <cstdint>
#include <cstring>
#include <deque>
#include <new>
#include <string>
#include <vector>

#include "apple_speech_core.h"

namespace {

constexpr int32_t kDefaultTimeoutMs = 120000;
constexpr size_t kMaxLocaleBytes = 128;
constexpr size_t kMaxLanguageBytes = 64;

enum OpKind { kOpOpen, kOpTranscribe, kOpClose };

struct Op;

struct Recognizer {
  void* handle = nullptr;
  napi_ref weakSelf = nullptr;
  napi_ref heldSelf = nullptr;
  bool busy = false;
  bool isOpen = false;
  bool closeRequested = false;
  std::deque<Op*> queue;
};

struct Op {
  Recognizer* owner = nullptr;
  OpKind kind = kOpOpen;
  napi_deferred deferred = nullptr;
  napi_async_work work = nullptr;
  std::vector<float> samples;
  std::string language;
  bool hasLanguage = false;
  int32_t timeoutMs = kDefaultTimeoutMs;
  int32_t status = APPLE_SPEECH_OK;
  std::string error;
  void* transcript = nullptr;
};

napi_value createError(napi_env env, const char* code, const std::string& message) {
  napi_value messageValue = nullptr;
  napi_value error = nullptr;
  napi_value codeValue = nullptr;
  napi_create_string_utf8(env, message.c_str(), NAPI_AUTO_LENGTH, &messageValue);
  napi_create_error(env, nullptr, messageValue, &error);
  napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &codeValue);
  napi_set_named_property(env, error, "code", codeValue);
  return error;
}

napi_value rejectedPromise(napi_env env, const char* code, const std::string& message) {
  napi_deferred deferred = nullptr;
  napi_value promise = nullptr;
  if (napi_create_promise(env, &deferred, &promise) != napi_ok) return nullptr;
  napi_reject_deferred(env, deferred, createError(env, code, message));
  return promise;
}

bool throwTypeError(napi_env env, const char* message) {
  napi_throw_type_error(env, nullptr, message);
  return false;
}

bool readString(napi_env env, napi_value value, std::string* out, size_t maxBytes, const char* message) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) {
    throwTypeError(env, message);
    return false;
  }
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    throwTypeError(env, message);
    return false;
  }
  if (length == 0 || length > maxBytes) {
    throwTypeError(env, message);
    return false;
  }
  std::string text(length, '\0');
  size_t written = 0;
  if (napi_get_value_string_utf8(env, value, &text[0], length + 1, &written) != napi_ok) {
    throwTypeError(env, message);
    return false;
  }
  text.resize(written);
  *out = std::move(text);
  return true;
}

void execute(napi_env /*env*/, void* data) {
  Op* op = static_cast<Op*>(data);
  Recognizer* recognizer = op->owner;
  char* error = nullptr;
  switch (op->kind) {
    case kOpOpen:
      op->status = apple_speech_recognizer_open(recognizer->handle, &error);
      break;
    case kOpTranscribe: {
      void* transcript = nullptr;
      op->status = apple_speech_recognizer_transcribe(
          recognizer->handle, op->samples.data(), op->samples.size(),
          op->hasLanguage ? op->language.c_str() : nullptr, op->timeoutMs,
          &transcript, &error);
      op->transcript = transcript;
      break;
    }
    case kOpClose:
      op->status = apple_speech_recognizer_close(recognizer->handle, &error);
      break;
  }
  if (error != nullptr) {
    op->error.assign(error);
    apple_speech_free(error);
  }
}

napi_value buildTranscript(napi_env env, void* transcript) {
  napi_value result = nullptr;
  napi_value text = nullptr;
  napi_value runs = nullptr;
  napi_value runArray = nullptr;
  const char* rawText = apple_speech_transcript_text(transcript);
  napi_create_object(env, &result);
  napi_create_string_utf8(env, rawText != nullptr ? rawText : "", NAPI_AUTO_LENGTH, &text);
  napi_set_named_property(env, result, "text", text);

  const int32_t runCount = apple_speech_transcript_run_count(transcript);
  napi_create_array_with_length(env, static_cast<size_t>(runCount > 0 ? runCount : 0), &runArray);
  for (int32_t index = 0; index < runCount; index += 1) {
    napi_value run = nullptr;
    napi_value runText = nullptr;
    napi_value startMs = nullptr;
    napi_value endMs = nullptr;
    const char* rawRun = apple_speech_transcript_run_text(transcript, index);
    napi_create_object(env, &run);
    napi_create_string_utf8(env, rawRun != nullptr ? rawRun : "", NAPI_AUTO_LENGTH, &runText);
    napi_set_named_property(env, run, "text", runText);
    napi_create_int32(env, apple_speech_transcript_run_start_ms(transcript, index), &startMs);
    napi_set_named_property(env, run, "startMs", startMs);
    napi_create_int32(env, apple_speech_transcript_run_end_ms(transcript, index), &endMs);
    napi_set_named_property(env, run, "endMs", endMs);
    napi_set_element(env, runArray, static_cast<uint32_t>(index), run);
  }
  napi_set_named_property(env, result, "runs", runArray);

  const double confidence = apple_speech_transcript_confidence(transcript);
  if (!std::isnan(confidence)) {
    napi_value confidenceValue = nullptr;
    napi_create_double(env, confidence, &confidenceValue);
    napi_set_named_property(env, result, "confidence", confidenceValue);
  }
  return result;
}

void startNext(napi_env env, Recognizer* recognizer);

void complete(napi_env env, napi_status asyncStatus, void* data) {
  Op* op = static_cast<Op*>(data);
  Recognizer* recognizer = op->owner;
  recognizer->busy = false;

  if (asyncStatus != napi_ok) {
    op->status = APPLE_SPEECH_FAILED;
    op->error = "Apple Speech work was cancelled before it ran";
  }

  if (op->status == APPLE_SPEECH_OK) {
    if (op->kind == kOpOpen) recognizer->isOpen = true;
    if (op->kind == kOpClose) recognizer->isOpen = false;
    napi_value result = nullptr;
    if (op->kind == kOpTranscribe) {
      result = buildTranscript(env, op->transcript);
    } else {
      napi_get_undefined(env, &result);
    }
    napi_resolve_deferred(env, op->deferred, result);
  } else {
    const char* code = apple_speech_status_code(op->status);
    const std::string message = op->error.empty() ? "Apple Speech operation failed" : op->error;
    napi_reject_deferred(env, op->deferred, createError(env, code != nullptr ? code : "APPLE_SPEECH_FAILED", message));
  }

  if (op->transcript != nullptr) {
    apple_speech_transcript_free(op->transcript);
    op->transcript = nullptr;
  }
  napi_delete_async_work(env, op->work);
  delete op;

  if (!recognizer->queue.empty()) {
    startNext(env, recognizer);
  } else if (recognizer->heldSelf != nullptr) {
    napi_delete_reference(env, recognizer->heldSelf);
    recognizer->heldSelf = nullptr;
  }
}

void startNext(napi_env env, Recognizer* recognizer) {
  if (recognizer->busy || recognizer->queue.empty()) return;
  Op* op = recognizer->queue.front();
  recognizer->queue.pop_front();
  recognizer->busy = true;

  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, "AppleSpeech", NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_async_work(env, nullptr, resourceName, execute, complete, op, &op->work) != napi_ok) {
    recognizer->busy = false;
    op->status = APPLE_SPEECH_FAILED;
    op->error = "Apple Speech could not schedule asynchronous work";
    op->work = nullptr;
    complete(env, napi_ok, op);
    return;
  }
  if (napi_queue_async_work(env, op->work) != napi_ok) {
    recognizer->busy = false;
    op->status = APPLE_SPEECH_FAILED;
    op->error = "Apple Speech could not queue asynchronous work";
    napi_delete_async_work(env, op->work);
    op->work = nullptr;
    complete(env, napi_ok, op);
  }
}

void enqueue(napi_env env, Recognizer* recognizer, Op* op) {
  if (recognizer->heldSelf == nullptr) {
    napi_value self = nullptr;
    if (napi_get_reference_value(env, recognizer->weakSelf, &self) == napi_ok && self != nullptr) {
      napi_create_reference(env, self, 1, &recognizer->heldSelf);
    }
  }
  recognizer->queue.push_back(op);
  if (!recognizer->busy) startNext(env, recognizer);
}

Recognizer* unwrap(napi_env env, napi_callback_info info, napi_value* thisArg) {
  size_t argc = 0;
  if (napi_get_cb_info(env, info, &argc, nullptr, thisArg, nullptr) != napi_ok || *thisArg == nullptr) {
    napi_throw_error(env, nullptr, "Apple Speech method called without a receiver");
    return nullptr;
  }
  Recognizer* recognizer = nullptr;
  if (napi_unwrap(env, *thisArg, reinterpret_cast<void**>(&recognizer)) != napi_ok || recognizer == nullptr) {
    napi_throw_error(env, nullptr, "Apple Speech method called on an invalid recognizer");
    return nullptr;
  }
  return recognizer;
}

napi_value openMethod(napi_env env, napi_callback_info info) {
  napi_value thisArg = nullptr;
  Recognizer* recognizer = unwrap(env, info, &thisArg);
  if (recognizer == nullptr) return nullptr;
  if (recognizer->closeRequested) {
    return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech recognizer is closed");
  }
  Op* op = new (std::nothrow) Op();
  if (op == nullptr) return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech ran out of memory");
  op->owner = recognizer;
  op->kind = kOpOpen;
  napi_value promise = nullptr;
  if (napi_create_promise(env, &op->deferred, &promise) != napi_ok) {
    delete op;
    napi_throw_error(env, nullptr, "Apple Speech could not create a promise");
    return nullptr;
  }
  enqueue(env, recognizer, op);
  return promise;
}

napi_value transcribeMethod(napi_env env, napi_callback_info info) {
  napi_value thisArg = nullptr;
  Recognizer* recognizer = unwrap(env, info, &thisArg);
  if (recognizer == nullptr) return nullptr;

  size_t argc = 2;
  napi_value argv[2] = {nullptr, nullptr};
  if (napi_get_cb_info(env, info, &argc, argv, &thisArg, nullptr) != napi_ok || argc < 1) {
    throwTypeError(env, "transcribe(samples, options?) requires a Float32Array of 16 kHz mono samples");
    return nullptr;
  }

  bool isTypedArray = false;
  napi_is_typedarray(env, argv[0], &isTypedArray);
  if (!isTypedArray) {
    throwTypeError(env, "transcribe samples must be a Float32Array");
    return nullptr;
  }
  napi_typedarray_type arrayType = napi_int8_array;
  size_t sampleCount = 0;
  void* rawData = nullptr;
  napi_value arrayBuffer = nullptr;
  size_t byteOffset = 0;
  if (napi_get_typedarray_info(env, argv[0], &arrayType, &sampleCount, &rawData, &arrayBuffer, &byteOffset) != napi_ok ||
      arrayType != napi_float32_array) {
    throwTypeError(env, "transcribe samples must be a Float32Array");
    return nullptr;
  }
  if (sampleCount == 0 || rawData == nullptr) {
    throwTypeError(env, "transcribe samples must contain at least one frame");
    return nullptr;
  }

  Op* op = new (std::nothrow) Op();
  if (op == nullptr) return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech ran out of memory");
  op->owner = recognizer;
  op->kind = kOpTranscribe;
  op->timeoutMs = kDefaultTimeoutMs;
  const float* samples = static_cast<const float*>(rawData);
  try {
    op->samples.assign(samples, samples + sampleCount);
  } catch (...) {
    delete op;
    return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech could not copy the audio samples");
  }

  if (argc >= 2) {
    napi_valuetype optionsType = napi_undefined;
    napi_typeof(env, argv[1], &optionsType);
    if (optionsType != napi_undefined && optionsType != napi_null) {
      if (optionsType != napi_object) {
        delete op;
        throwTypeError(env, "transcribe options must be an object when provided");
        return nullptr;
      }
      napi_value languageValue = nullptr;
      napi_get_named_property(env, argv[1], "language", &languageValue);
      napi_valuetype languageType = napi_undefined;
      if (languageValue != nullptr) napi_typeof(env, languageValue, &languageType);
      if (languageType != napi_undefined && languageType != napi_null) {
        if (!readString(env, languageValue, &op->language, kMaxLanguageBytes, "transcribe language must be a non-empty locale identifier string")) {
          delete op;
          return nullptr;
        }
        op->hasLanguage = true;
      }

      napi_value timeoutValue = nullptr;
      napi_get_named_property(env, argv[1], "timeoutMs", &timeoutValue);
      napi_valuetype timeoutType = napi_undefined;
      if (timeoutValue != nullptr) napi_typeof(env, timeoutValue, &timeoutType);
      if (timeoutType != napi_undefined && timeoutType != napi_null) {
        double timeout = 0;
        if (timeoutType != napi_number || napi_get_value_double(env, timeoutValue, &timeout) != napi_ok ||
            !std::isfinite(timeout) || std::floor(timeout) != timeout || timeout < 1 ||
            timeout > static_cast<double>(INT32_MAX)) {
          delete op;
          throwTypeError(env, "transcribe timeoutMs must be a positive integer number of milliseconds");
          return nullptr;
        }
        op->timeoutMs = static_cast<int32_t>(timeout);
      }
    }
  }

  if (recognizer->closeRequested) {
    delete op;
    return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech recognizer is closed");
  }

  napi_value promise = nullptr;
  if (napi_create_promise(env, &op->deferred, &promise) != napi_ok) {
    delete op;
    napi_throw_error(env, nullptr, "Apple Speech could not create a promise");
    return nullptr;
  }
  enqueue(env, recognizer, op);
  return promise;
}

napi_value closeMethod(napi_env env, napi_callback_info info) {
  napi_value thisArg = nullptr;
  Recognizer* recognizer = unwrap(env, info, &thisArg);
  if (recognizer == nullptr) return nullptr;

  if (recognizer->closeRequested) {
    napi_deferred deferred = nullptr;
    napi_value promise = nullptr;
    napi_value undefinedValue = nullptr;
    if (napi_create_promise(env, &deferred, &promise) != napi_ok) return nullptr;
    napi_get_undefined(env, &undefinedValue);
    napi_resolve_deferred(env, deferred, undefinedValue);
    return promise;
  }
  recognizer->closeRequested = true;

  Op* op = new (std::nothrow) Op();
  if (op == nullptr) return rejectedPromise(env, "APPLE_SPEECH_FAILED", "Apple Speech ran out of memory");
  op->owner = recognizer;
  op->kind = kOpClose;
  napi_value promise = nullptr;
  if (napi_create_promise(env, &op->deferred, &promise) != napi_ok) {
    delete op;
    napi_throw_error(env, nullptr, "Apple Speech could not create a promise");
    return nullptr;
  }
  enqueue(env, recognizer, op);
  return promise;
}

napi_value constructor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_value thisArg = nullptr;
  if (napi_get_cb_info(env, info, &argc, argv, &thisArg, nullptr) != napi_ok || thisArg == nullptr) {
    napi_throw_error(env, nullptr, "Apple Speech recognizer could not be constructed");
    return nullptr;
  }
  if (argc < 1) {
    throwTypeError(env, "new Recognizer(locale) requires a locale identifier string");
    return nullptr;
  }
  std::string locale;
  if (!readString(env, argv[0], &locale, kMaxLocaleBytes, "new Recognizer(locale) requires a locale identifier string")) {
    return nullptr;
  }
  for (unsigned char character : locale) {
    if (character < 0x20 || character > 0x7e) {
      throwTypeError(env, "locale must be an ASCII identifier");
      return nullptr;
    }
  }

  char* error = nullptr;
  void* handle = nullptr;
  const int32_t status = apple_speech_recognizer_create(locale.c_str(), &handle, &error);
  if (status != APPLE_SPEECH_OK || handle == nullptr) {
    const char* code = apple_speech_status_code(status);
    napi_value messageValue = nullptr;
    napi_value jsError = nullptr;
    napi_value codeValue = nullptr;
    const char* rawMessage = error != nullptr ? error : "Apple Speech recognizer could not be created";
    napi_create_string_utf8(env, rawMessage, NAPI_AUTO_LENGTH, &messageValue);
    napi_create_error(env, nullptr, messageValue, &jsError);
    napi_create_string_utf8(env, code != nullptr ? code : "APPLE_SPEECH_FAILED", NAPI_AUTO_LENGTH, &codeValue);
    napi_set_named_property(env, jsError, "code", codeValue);
    if (error != nullptr) apple_speech_free(error);
    napi_throw(env, jsError);
    return nullptr;
  }
  if (error != nullptr) apple_speech_free(error);

  Recognizer* recognizer = new (std::nothrow) Recognizer();
  if (recognizer == nullptr) {
    apple_speech_recognizer_destroy(handle);
    napi_throw_error(env, nullptr, "Apple Speech ran out of memory");
    return nullptr;
  }
  recognizer->handle = handle;
  if (napi_wrap(env, thisArg, recognizer, [](napi_env env, void* data, void* /*hint*/) {
        Recognizer* self = static_cast<Recognizer*>(data);
        if (self->weakSelf != nullptr) napi_delete_reference(env, self->weakSelf);
        if (self->handle != nullptr) apple_speech_recognizer_destroy(self->handle);
        delete self;
      }, nullptr, nullptr) != napi_ok) {
    apple_speech_recognizer_destroy(handle);
    delete recognizer;
    napi_throw_error(env, nullptr, "Apple Speech recognizer could not be wrapped");
    return nullptr;
  }
  if (napi_create_reference(env, thisArg, 0, &recognizer->weakSelf) != napi_ok) {
    napi_throw_error(env, nullptr, "Apple Speech recognizer could not be registered");
    return nullptr;
  }
  return thisArg;
}

napi_value describe(napi_env env, napi_callback_info /*info*/) {
  int32_t apiVersion = 0;
  char* osVersion = nullptr;
  char* osBuild = nullptr;
  const int32_t status = apple_speech_describe(&apiVersion, &osVersion, &osBuild);
  if (status != APPLE_SPEECH_OK) {
    napi_throw_error(env, nullptr, "Apple Speech runtime description failed");
    return nullptr;
  }
  napi_value result = nullptr;
  napi_value versionValue = nullptr;
  napi_value osValue = nullptr;
  napi_value buildValue = nullptr;
  napi_create_object(env, &result);
  napi_create_int32(env, apiVersion, &versionValue);
  napi_set_named_property(env, result, "apiVersion", versionValue);
  napi_create_string_utf8(env, osVersion != nullptr ? osVersion : "", NAPI_AUTO_LENGTH, &osValue);
  napi_set_named_property(env, result, "osVersion", osValue);
  napi_create_string_utf8(env, osBuild != nullptr ? osBuild : "", NAPI_AUTO_LENGTH, &buildValue);
  napi_set_named_property(env, result, "osBuild", buildValue);
  if (osVersion != nullptr) apple_speech_free(osVersion);
  if (osBuild != nullptr) apple_speech_free(osBuild);
  return result;
}

}  // namespace

NAPI_MODULE_INIT() {
  napi_property_descriptor methods[] = {
      {"open", nullptr, openMethod, nullptr, nullptr, nullptr, napi_default_method, nullptr},
      {"transcribe", nullptr, transcribeMethod, nullptr, nullptr, nullptr, napi_default_method, nullptr},
      {"close", nullptr, closeMethod, nullptr, nullptr, nullptr, napi_default_method, nullptr},
  };
  napi_value constructorValue = nullptr;
  if (napi_define_class(env, "Recognizer", NAPI_AUTO_LENGTH, constructor, nullptr,
                        sizeof(methods) / sizeof(methods[0]), methods, &constructorValue) != napi_ok) {
    napi_throw_error(env, nullptr, "Apple Speech could not define the Recognizer class");
    return nullptr;
  }
  napi_set_named_property(env, exports, "Recognizer", constructorValue);

  napi_value describeValue = nullptr;
  if (napi_create_function(env, "describe", NAPI_AUTO_LENGTH, describe, nullptr, &describeValue) != napi_ok) {
    napi_throw_error(env, nullptr, "Apple Speech could not define describe()");
    return nullptr;
  }
  napi_set_named_property(env, exports, "describe", describeValue);

  // The contract names the module surface `AppleSpeech`; keep the direct
  // exports as well so both `addon.describe` and `addon.AppleSpeech.describe`
  // resolve to the same functions.
  napi_set_named_property(env, exports, "AppleSpeech", exports);
  return exports;
}
