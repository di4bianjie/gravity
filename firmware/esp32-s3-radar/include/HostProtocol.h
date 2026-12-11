#pragma once
#include "HostHttp.h"
#include <GravityCore.h>

namespace gravity {
enum class UploadKind { Legacy, Observation, Clear };
enum class ClearOutcome { Missing, Applied, AlreadyRevoked, Superseded };
struct EventResult {
    http::Response wire;
    Reply reply;
    ClearOutcome outcome = ClearOutcome::Missing;
    bool authenticatedRejection() const;
    Action action() const;
};
EventResult readEventReply(http::Response wire, const char* body, UploadKind kind, uint32_t generation);
bool observationFresh(uint32_t capturedAt, uint32_t now);
bool mayApplyObservation(const Reply& reply, uint32_t sentGeneration, uint32_t activeGeneration,
                         uint32_t capturedAt, uint32_t now);
}
