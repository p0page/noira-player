using System.Net.Http;
using NoiraPlayer.App.Storage;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.App.Services
{
    internal static class EmbyClientFactory
    {
        public static string ClientVersion
        {
            get
            {
                var version = Windows.ApplicationModel.Package.Current.Id.Version;
                return $"{version.Major}.{version.Minor}.{version.Build}";
            }
        }

        public static EmbyClientOptions CreateOptions(EmbySession session)
        {
            return new EmbyClientOptions
            {
                ServerUrl = session.ServerUrl,
                ClientName = "Noira",
                ClientVersion = ClientVersion,
                DeviceName = "Xbox",
                DeviceId = new ApplicationDataDeviceIdProvider().GetOrCreate()
            };
        }

        public static HttpClient CreateValidationClient() =>
            new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });

        public static EmbyApiClient Create(HttpClient httpClient, EmbySession session)
        {
            httpClient.Timeout = EmbyRequestTimeoutPolicy.InteractiveRequestTimeout;
            return new EmbyApiClient(httpClient, CreateOptions(session));
        }
    }
}
