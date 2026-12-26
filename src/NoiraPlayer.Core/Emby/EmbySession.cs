namespace NoiraPlayer.Core.Emby
{
    public sealed class EmbySession
    {
        // Identifies the local account. Never included in Emby requests.
        public string LocalAccountId { get; set; } = "";
        public string ServerUrl { get; set; } = "";
        public string EmbyServerId { get; set; } = "";
        public string UserId { get; set; } = "";
        public string AccessToken { get; set; } = "";
        public string UserName { get; set; } = "";

        public bool SharesLoginWith(EmbySession other) =>
            UserId == other.UserId && AccessToken.Length > 0 && AccessToken == other.AccessToken &&
            (EmbyServerId.Length == 0 || EmbyServerId == other.EmbyServerId);
    }
}
