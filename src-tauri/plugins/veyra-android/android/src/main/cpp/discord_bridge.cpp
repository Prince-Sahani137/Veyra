#define DISCORDPP_IMPLEMENTATION
#include "discordpp.h"

#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <utility>

namespace {

constexpr const char* kLogTag = "VeyraDiscord";
std::unique_ptr<discordpp::Client> g_client;
std::atomic_bool g_connected{false};
bool g_enabled = false;
bool g_has_presence = false;

struct TrackState {
    std::string status;
    std::string title;
    std::string artist;
    std::string album;
    uint64_t duration_ms = 0;
    uint64_t position_ms = 0;
};

std::optional<TrackState> g_latest;

std::string from_java(JNIEnv* env, jstring value) {
    if (value == nullptr) return {};
    const char* chars = env->GetStringUTFChars(value, nullptr);
    if (chars == nullptr) return {};
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}

// Discord limits these activity fields to 128 UTF-8 characters. Preserve
// complete UTF-8 sequences and remove control characters before publishing.
std::optional<std::string> fit_field(const std::string& input) {
    std::string output;
    output.reserve(std::min<size_t>(input.size(), 128));

    for (size_t i = 0; i < input.size() && output.size() < 128;) {
        const auto first = static_cast<unsigned char>(input[i]);
        size_t width = 1;
        if ((first & 0xE0) == 0xC0) width = 2;
        else if ((first & 0xF0) == 0xE0) width = 3;
        else if ((first & 0xF8) == 0xF0) width = 4;
        if (i + width > input.size() || output.size() + width > 128) break;

        const bool control = width == 1 && (first < 0x20 || first == 0x7F);
        if (!control) output.append(input, i, width);
        i += width;
    }

    const auto first = output.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return std::nullopt;
    const auto last = output.find_last_not_of(" \t\r\n");
    output = output.substr(first, last - first + 1);
    if (output.size() < 2) return std::nullopt;
    return output;
}

uint64_t now_ms() {
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    const auto value = std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
    return value > 0 ? static_cast<uint64_t>(value) : 0;
}

void clear_presence() {
    if (g_client && g_has_presence) {
        g_client->ClearRichPresence();
    }
    g_has_presence = false;
    g_connected.store(false, std::memory_order_relaxed);
}

void publish_latest() {
    if (!g_client || !g_enabled || !g_latest || g_latest->status == "idle") {
        clear_presence();
        return;
    }

    const auto details = fit_field(g_latest->title);
    if (!details) {
        clear_presence();
        return;
    }

    discordpp::Activity activity{};
    activity.SetType(discordpp::ActivityTypes::Listening);
    activity.SetDetails(details);

    std::string state = g_latest->artist;
    const bool playing = g_latest->status == "playing";
    if (!playing) {
        state = state.empty() ? "Paused" : state + " · Paused";
    }
    if (const auto fitted_state = fit_field(state)) {
        activity.SetState(fitted_state);
    }

    if (playing) {
        discordpp::ActivityTimestamps timestamps{};
        const uint64_t now = now_ms();
        const uint64_t start = now > g_latest->position_ms
            ? now - g_latest->position_ms
            : 0;
        timestamps.SetStart(start);
        if (g_latest->duration_ms > 0 &&
            start <= std::numeric_limits<uint64_t>::max() - g_latest->duration_ms) {
            timestamps.SetEnd(start + g_latest->duration_ms);
        }
        activity.SetTimestamps(timestamps);
    }

    g_has_presence = true;
    g_client->UpdateRichPresence(
        std::move(activity),
        [](discordpp::ClientResult result) {
            const bool successful = result.Successful();
            g_connected.store(successful, std::memory_order_relaxed);
            if (!successful) {
                __android_log_print(
                    ANDROID_LOG_WARN,
                    kLogTag,
                    "Discord did not accept the Rich Presence update"
                );
            }
        }
    );
}

} // namespace

extern "C" JNIEXPORT void JNICALL
Java_io_github_princesahani_veyra_playback_DiscordNativeBridge_nativeInitialize(
    JNIEnv* env, jclass, jstring application_id
) {
    if (g_client) return;
    const std::string id_text = from_java(env, application_id);
    if (id_text.empty()) return;

    try {
        const uint64_t application_id_value = std::stoull(id_text);
        if (application_id_value == 0) return;
        g_client = std::make_unique<discordpp::Client>();
        g_client->SetApplicationId(application_id_value);
    } catch (const std::exception& error) {
        __android_log_print(ANDROID_LOG_ERROR, kLogTag, "Invalid Discord application ID: %s", error.what());
    }
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_princesahani_veyra_playback_DiscordNativeBridge_nativeSetEnabled(
    JNIEnv*, jclass, jboolean enabled
) {
    const bool next = enabled == JNI_TRUE;
    if (g_enabled == next) return;
    g_enabled = next;
    if (g_enabled) {
        publish_latest();
    } else {
        clear_presence();
    }
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_princesahani_veyra_playback_DiscordNativeBridge_nativeUpdate(
    JNIEnv* env,
    jclass,
    jstring status,
    jstring title,
    jstring artist,
    jstring album,
    jlong duration_ms,
    jlong position_ms
) {
    TrackState next;
    next.status = from_java(env, status);
    next.title = from_java(env, title);
    next.artist = from_java(env, artist);
    next.album = from_java(env, album);
    next.duration_ms = duration_ms > 0 ? static_cast<uint64_t>(duration_ms) : 0;
    next.position_ms = position_ms > 0 ? static_cast<uint64_t>(position_ms) : 0;

    if (next.status == "idle") {
        g_latest.reset();
        clear_presence();
        return;
    }

    g_latest = std::move(next);
    publish_latest();
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_princesahani_veyra_playback_DiscordNativeBridge_nativeRunCallbacks(
    JNIEnv*, jclass
) {
    discordpp::RunCallbacks();
}

extern "C" JNIEXPORT jboolean JNICALL
Java_io_github_princesahani_veyra_playback_DiscordNativeBridge_nativeIsConnected(
    JNIEnv*, jclass
) {
    return g_connected.load(std::memory_order_relaxed) ? JNI_TRUE : JNI_FALSE;
}
