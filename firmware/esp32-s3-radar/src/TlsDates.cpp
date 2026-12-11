#include "TlsDates.h"
#include <tuple>

namespace gravity {
namespace {
std::tuple<int,int,int,int,int,int> stamp(const mbedtls_x509_time& t) {
    return std::make_tuple(t.year, t.mon, t.day, t.hour, t.min, t.sec);
}
}

int verifyCertificateDates(void* context, mbedtls_x509_crt* certificate, int, uint32_t* flags) {
    const std::time_t now = context ? (*static_cast<VerifiedTime*>(context))() : 0;
    std::tm utc{};
#if defined(_WIN32)
    const bool converted = gmtime_s(&utc, &now) == 0;
#else
    const bool converted = gmtime_r(&now, &utc) != nullptr;
#endif
    if (!certificate || !converted || now <= 0) {
        *flags |= MBEDTLS_X509_BADCERT_OTHER;
        return 0;
    }
    const auto current = std::make_tuple(utc.tm_year+1900, utc.tm_mon+1, utc.tm_mday,
                                         utc.tm_hour, utc.tm_min, utc.tm_sec);
    if (current < stamp(certificate->valid_from)) *flags |= MBEDTLS_X509_BADCERT_FUTURE;
    if (current > stamp(certificate->valid_to)) *flags |= MBEDTLS_X509_BADCERT_EXPIRED;
    return 0;
}
}
