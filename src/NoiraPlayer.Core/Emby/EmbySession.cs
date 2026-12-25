namespace NoiraPlayer.Core.Emby
{
    public sealed class EmbySession
    {
        public string ServerUrl { get; set; } = "";
        public string ServerId { get; set; } = "";
        public string UserId { get; set; } = "";
        public string AccessToken { get; set; } = "";
        public string UserName { get; set; } = "";

        public bool SharesLoginWith(EmbySession other) =>
            UserId == other.UserId && AccessToken.Length > 0 && AccessToken == other.AccessToken &&
            (ServerId.Length == 0 || ServerId == other.ServerId);
    }
}
