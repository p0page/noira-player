using System;
using System.Linq;
using System.Net;
using System.Net.Http;

namespace NoiraPlayer.Core.Emby;

// Read error headers before disposing the response. Do not expose arbitrary headers to Web.
public sealed class ParentalControlException() :
    HttpRequestException("ParentalControl", null, HttpStatusCode.Forbidden);

public static class EmbyResponse
{
    public static bool IsParentalControl(HttpResponseMessage response) =>
        (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) &&
        response.Headers.TryGetValues("X-Application-Error-Code", out var codes) &&
        codes.Any(value => string.Equals(value.Trim(), "ParentalControl", StringComparison.OrdinalIgnoreCase));

    internal static void EnsureSuccess(HttpResponseMessage response)
    {
        if (IsParentalControl(response)) throw new ParentalControlException();
        response.EnsureSuccessStatusCode();
    }
}
