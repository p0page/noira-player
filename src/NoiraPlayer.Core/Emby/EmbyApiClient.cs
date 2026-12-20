using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using System.Threading.Tasks;
using NoiraPlayer.Core.Playback;

namespace NoiraPlayer.Core.Emby
{
    public sealed partial class EmbyApiClient
    {
        private const string ItemListFields = "Overview,ProductionYear,RunTimeTicks,PrimaryImageAspectRatio,ChildCount,UserData,Artists,AlbumArtists";
        private const string ImageTypeList = "Primary,Backdrop,Thumb,Banner,Logo";

        private readonly HttpClient _http;
        private readonly EmbyClientOptions _options;

        public EmbyApiClient(HttpClient http, EmbyClientOptions options)
        {
            _http = http;
            _options = options;
            _http.BaseAddress = new Uri(options.ServerUrl.TrimEnd('/') + "/");
        }

        public async Task<EmbySession> AuthenticateAsync(string username, string password)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "Users/AuthenticateByName");
            EmbyAuthorization.Apply(request, _options);
            var json = JsonSerializer.Serialize(
                new AuthRequestDto { Username = username, Pw = password },
                EmbyApiJsonContext.Default.AuthRequestDto);
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.AuthResponseDto)
                ?? throw new InvalidOperationException("Emby authentication response was empty.");

            return new EmbySession
            {
                ServerUrl = _options.ServerUrl.TrimEnd('/'),
                UserId = dto.User.Id,
                UserName = dto.User.Name,
                AccessToken = dto.AccessToken
            };
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetLatestItemsAsync(EmbySession session)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "IncludeItemTypes", "Movie,Series,Episode");
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddQueryParameter(parameters, "Limit", "50");
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Items/Latest?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoList) ?? new List<ItemDto>();
            return dto.Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetLatestItemsAsync(
            EmbySession session,
            string parentId,
            string includeItemTypes,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "ParentId", parentId);
            AddQueryParameter(parameters, "IncludeItemTypes", includeItemTypes);
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Items/Latest?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoList) ?? new List<ItemDto>();
            return dto.Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetResumeItemsAsync(EmbySession session, int limit = 20)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "IncludeItemTypes", "Movie,Episode");
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Items/Resume?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyLibraryView>> GetUserViewsAsync(EmbySession session)
        {
            var parameters = new List<string>();
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Views?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ViewDtoItemList) ?? new ItemListDto<ViewDto>();
            return (dto.Items ?? new List<ViewDto>()).Select(MapView).ToList();
        }

        public async Task<IReadOnlyList<EmbyHomeSection>> GetHomeSectionsAsync(EmbySession session)
        {
            var parameters = new List<string>();
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/HomeSections?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.HomeSectionDtoList) ?? new List<HomeSectionDto>();
            return dto.Select(MapHomeSection).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetHomeSectionItemsAsync(
            EmbySession session,
            string sectionId,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Sections/{EscapeUriComponent(sectionId)}/Items?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetPlaylistItemsAsync(
            EmbySession session,
            string playlistId,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Playlists/{EscapeUriComponent(playlistId)}/Items?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<EmbyLiveTvInfo> GetLiveTvInfoAsync(EmbySession session)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "LiveTv/Info");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.LiveTvInfoDto) ?? new LiveTvInfoDto();
            return new EmbyLiveTvInfo
            {
                IsEnabled = dto.IsEnabled,
                EnabledUserIds = dto.EnabledUsers ?? new List<string>()
            };
        }

        public async Task<IReadOnlyList<EmbyLiveTvChannel>> GetLiveTvChannelsAsync(
            EmbySession session,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Fields", "CurrentProgram,Overview,PrimaryImageAspectRatio,ImageTags,BackdropImageTags");
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"LiveTv/Channels?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.LiveTvChannelDtoItemList) ?? new ItemListDto<LiveTvChannelDto>();
            return (dto.Items ?? new List<LiveTvChannelDto>()).Select(MapLiveTvChannel).ToList();
        }

        public async Task<IReadOnlyList<EmbyLiveTvProgram>> GetLiveTvProgramsAsync(
            EmbySession session,
            string channelIds,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "ChannelIds", channelIds);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddQueryParameter(parameters, "Fields", "Overview");

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"LiveTv/Programs?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.LiveTvProgramDtoItemList) ?? new ItemListDto<LiveTvProgramDto>();
            return (dto.Items ?? new List<LiveTvProgramDto>()).Select(MapLiveTvProgram).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetNextUpItemsAsync(EmbySession session, int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Shows/NextUp?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public Task<IReadOnlyList<EmbyMediaItem>> GetChildrenAsync(
            EmbySession session,
            string parentId,
            string includeItemTypes)
        {
            return GetItemsAsync(session, new EmbyItemsQuery
            {
                ParentId = parentId,
                IncludeItemTypes = includeItemTypes,
                SortBy = "SortName",
                SortOrder = "Ascending",
                Limit = 100,
                Recursive = false
            });
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetSeriesSeasonsAsync(
            EmbySession session,
            string seriesId)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Shows/{EscapeUriComponent(seriesId)}/Seasons?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetSeriesEpisodesAsync(
            EmbySession session,
            string seriesId,
            string seasonId,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "SeasonId", seasonId);
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Shows/{EscapeUriComponent(seriesId)}/Episodes?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetItemsAsync(EmbySession session, EmbyItemsQuery query)
        {
            if (query == null)
            {
                throw new ArgumentNullException(nameof(query));
            }

            using var request = new HttpRequestMessage(HttpMethod.Get, BuildItemsPath(session, query));
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetSimilarItemsAsync(
            EmbySession session,
            string itemId,
            int limit)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Limit", Math.Max(1, limit).ToString());
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Items/{EscapeUriComponent(itemId)}/Similar?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoItemList) ?? new ItemListDto<ItemDto>();
            return (dto.Items ?? new List<ItemDto>()).Select(MapItem).ToList();
        }

        public async Task<IReadOnlyList<EmbyMediaItem>> GetItemAncestorsAsync(
            EmbySession session,
            string itemId)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Items/{EscapeUriComponent(itemId)}/Ancestors?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDtoList) ?? new List<ItemDto>();
            return dto.Select(MapItem).ToList();
        }

        public async Task AddItemToCollectionAsync(
            EmbySession session,
            string collectionId,
            string itemId)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "Ids", itemId);

            using var request = new HttpRequestMessage(
                HttpMethod.Post,
                $"Collections/{EscapeUriComponent(collectionId)}/Items?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
        }

        public async Task<EmbyAddToPlaylistResult> AddItemToPlaylistAsync(
            EmbySession session,
            string playlistId,
            string itemId)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "Ids", itemId);

            using var request = new HttpRequestMessage(
                HttpMethod.Post,
                $"Playlists/{EscapeUriComponent(playlistId)}/Items?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.AddToPlaylistResultDto) ?? new AddToPlaylistResultDto();
            return new EmbyAddToPlaylistResult
            {
                Id = dto.Id ?? "",
                ItemAddedCount = dto.ItemAddedCount
            };
        }

        public Task<IReadOnlyList<EmbyMediaItem>> SearchItemsAsync(
            EmbySession session,
            string searchTerm,
            string includeItemTypes)
        {
            return GetItemsAsync(session, new EmbyItemsQuery
            {
                SearchTerm = searchTerm,
                IncludeItemTypes = includeItemTypes
            });
        }

        public async Task<EmbyMediaItem> GetItemAsync(EmbySession session, string itemId)
        {
            var parameters = new List<string>();
            AddQueryParameter(
                parameters,
                "Fields",
                "Overview,ProductionYear,RunTimeTicks,ChildCount,MediaSources,UserData,People,Genres,Studios,Tags");
            AddImageQueryParameters(parameters);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Users/{EscapeUriComponent(session.UserId)}/Items/{EscapeUriComponent(itemId)}?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.ItemDto)
                ?? throw new InvalidOperationException("Emby item response was empty.");
            return MapItem(dto);
        }

        public Task<EmbyUserData> SetFavoriteAsync(EmbySession session, string itemId, bool isFavorite) =>
            SendUserDataMutationAsync(_http, _options, session, itemId, "favorite", isFavorite);

        public Task<EmbyUserData> SetPlayedAsync(EmbySession session, string itemId, bool isPlayed) =>
            SendUserDataMutationAsync(_http, _options, session, itemId, "played", isPlayed);

        public async Task<IReadOnlyList<EmbyMediaSource>> GetPlaybackInfoAsync(
            EmbySession session,
            string itemId,
            string mediaSourceId = "")
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "UserId", session.UserId);
            AddQueryParameter(parameters, "MediaSourceId", mediaSourceId);

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"Items/{EscapeUriComponent(itemId)}/PlaybackInfo?{string.Join("&", parameters)}");
            EmbyAuthorization.Apply(request, _options, session);

            using var response = await _http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.PlaybackInfoDto) ?? new PlaybackInfoDto();
            var mediaSources = dto.MediaSources ?? new List<MediaSourceDto>();
            return mediaSources.Select(source => MapMediaSource(session, itemId, dto.PlaySessionId, source)).ToList();
        }

        public async Task<string> GetSubtitleTextAsync(EmbySession session, string itemId, string sourceId, int index)
        {
            if (index < 0) throw new ArgumentOutOfRangeException(nameof(index));
            using var timeout = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(5));
            using var request = new HttpRequestMessage(HttpMethod.Get,
                $"Videos/{EscapeUriComponent(itemId)}/{EscapeUriComponent(sourceId)}/Subtitles/{index}/Stream.srt");
            EmbyAuthorization.Apply(request, _options, session);
            using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token)
                .ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            await response.Content.LoadIntoBufferAsync(4 * 1024 * 1024, timeout.Token).ConfigureAwait(false);
            var text = await response.Content.ReadAsStringAsync(timeout.Token).ConfigureAwait(false);
            if (!text.Contains("-->", StringComparison.Ordinal))
                throw new System.IO.InvalidDataException("未获取到有效字幕。");
            return text;
        }

        public async Task ReportProgressAsync(EmbySession session, PlaybackProgressRequest progress)
        {
            if (progress == null)
            {
                throw new ArgumentNullException(nameof(progress));
            }

            ValidatePlaybackSessionRequest(progress, nameof(progress));

            if (!Enum.IsDefined(typeof(PlaybackProgressEvent), progress.EventName))
            {
                throw new ArgumentOutOfRangeException(nameof(progress), "Playback progress event is not supported.");
            }

            await PostJsonAsync(session, "Sessions/Playing/Progress", progress).ConfigureAwait(false);
        }

        public Task ReportPlaybackStartAsync(EmbySession session, PlaybackSessionRequest playback)
        {
            return ReportPlaybackSessionAsync(session, playback, "Sessions/Playing", nameof(playback));
        }

        public Task ReportPlaybackStoppedAsync(EmbySession session, PlaybackSessionRequest playback)
        {
            return ReportPlaybackSessionAsync(session, playback, "Sessions/Playing/Stopped", nameof(playback));
        }

        public string GetImageUrl(EmbySession session, string itemId, string imageType, int maxWidth)
        {
            return
                $"{session.ServerUrl.TrimEnd('/')}/Items/{EscapeUriComponent(itemId)}/Images/{EscapeUriComponent(imageType)}" +
                $"?maxWidth={maxWidth}&quality=90&api_key={EscapeUriComponent(session.AccessToken)}";
        }

        private async Task ReportPlaybackSessionAsync(
            EmbySession session,
            PlaybackSessionRequest playback,
            string path,
            string parameterName)
        {
            if (playback == null)
            {
                throw new ArgumentNullException(parameterName);
            }

            ValidatePlaybackSessionRequest(playback, parameterName);
            await PostJsonAsync(session, path, playback).ConfigureAwait(false);
        }

        internal static async Task<EmbyUserData> SendUserDataMutationAsync(
            HttpClient http, EmbyClientOptions options, EmbySession session, string itemId, string field, bool value)
        {
            var resource = field switch
            {
                "favorite" => "FavoriteItems",
                "played" => "PlayedItems",
                _ => throw new ArgumentOutOfRangeException(nameof(field))
            };
            var path = $"Users/{EscapeUriComponent(session.UserId)}/{resource}/{EscapeUriComponent(itemId)}" +
                (value ? "" : "/Delete");
            var uri = new Uri(options.ServerUrl.TrimEnd('/') + "/" + path);
            using var request = new HttpRequestMessage(HttpMethod.Post, uri);
            EmbyAuthorization.Apply(request, options, session);

            using var response = await http.SendAsync(request).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
            if (string.IsNullOrWhiteSpace(body))
            {
                return new EmbyUserData { IsFavorite = field == "favorite" && value, Played = field == "played" && value };
            }

            var dto = JsonSerializer.Deserialize(body, EmbyApiJsonContext.Default.UserDataDto) ?? new UserDataDto();
            return MapUserData(dto);
        }

        private void ValidatePlaybackSessionRequest(PlaybackSessionRequest playback, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(playback.ItemId))
            {
                throw new ArgumentException("Playback session reporting requires an item id.", parameterName);
            }

            if (string.IsNullOrWhiteSpace(playback.MediaSourceId))
            {
                throw new ArgumentException("Playback session reporting requires a media source id.", parameterName);
            }

            if (!Enum.IsDefined(typeof(PlaybackPlayMethod), playback.PlayMethod))
            {
                throw new ArgumentOutOfRangeException(parameterName, "Playback play method is not supported.");
            }
        }

        private Task PostJsonAsync(EmbySession session, string path, PlaybackProgressRequest body)
        {
            return PostJsonAsync(session, path, body, EmbyApiJsonContext.Default.PlaybackProgressRequest);
        }

        private Task PostJsonAsync(EmbySession session, string path, PlaybackSessionRequest body)
        {
            return PostJsonAsync(session, path, body, EmbyApiJsonContext.Default.PlaybackSessionRequest);
        }

        private async Task PostJsonAsync<TBody>(
            EmbySession session,
            string path,
            TBody body,
            JsonTypeInfo<TBody> jsonTypeInfo)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path);
            EmbyAuthorization.Apply(request, _options, session);
            var json = JsonSerializer.Serialize(body, jsonTypeInfo);
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");

            using var deadline = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(4));
            using var response = await _http.SendAsync(request, deadline.Token).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
        }

        private static string BuildItemsPath(EmbySession session, EmbyItemsQuery query)
        {
            var parameters = new List<string>();
            AddQueryParameter(parameters, "ParentId", query.ParentId);
            AddQueryParameter(parameters, "IncludeItemTypes", query.IncludeItemTypes);
            AddQueryParameter(parameters, "CollectionType", query.CollectionTypes);
            AddQueryParameter(parameters, "MediaTypes", query.MediaTypes);
            AddQueryParameter(parameters, "SearchTerm", query.SearchTerm);
            AddQueryParameter(parameters, "SortBy", query.SortBy);
            AddQueryParameter(parameters, "SortOrder", query.SortOrder);
            AddQueryParameter(parameters, "Filters", query.Filters);
            AddQueryParameter(parameters, "GenreIds", query.GenreIds);
            AddQueryParameter(parameters, "Genres", query.Genres);
            AddQueryParameter(parameters, "PersonIds", query.PersonIds);
            AddQueryParameter(parameters, "StudioIds", query.StudioIds);
            AddQueryParameter(parameters, "Studios", query.Studios);
            AddQueryParameter(parameters, "Tags", query.Tags);
            AddQueryParameter(parameters, "ArtistIds", query.ArtistIds);
            AddQueryParameter(parameters, "AlbumArtistIds", query.AlbumArtistIds);
            AddQueryParameter(parameters, "Ids", query.Ids);
            AddQueryParameter(parameters, "IsFavorite", query.IsFavorite);
            AddQueryParameter(parameters, "IsPlayed", query.IsPlayed);
            AddQueryParameter(parameters, "IsFolder", query.IsFolder);
            AddQueryParameter(parameters, "StartIndex", Math.Max(0, query.StartIndex).ToString());
            AddQueryParameter(parameters, "Limit", Math.Max(1, query.Limit).ToString());
            AddQueryParameter(parameters, "Recursive", query.Recursive ? "true" : "false");
            AddQueryParameter(parameters, "Fields", ItemListFields);
            AddImageQueryParameters(parameters);

            return $"Users/{EscapeUriComponent(session.UserId)}/Items?{string.Join("&", parameters)}";
        }

        private static void AddImageQueryParameters(List<string> parameters)
        {
            AddQueryParameter(parameters, "EnableImages", "true");
            AddQueryParameter(parameters, "EnableImageTypes", ImageTypeList);
            AddQueryParameter(parameters, "ImageTypeLimit", "1");
        }

        private static void AddQueryParameter(List<string> parameters, string name, string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return;
            }

            parameters.Add($"{name}={EscapeUriComponent(value)}");
        }

        private static void AddQueryParameter(List<string> parameters, string name, bool? value)
        {
            if (!value.HasValue)
            {
                return;
            }

            AddQueryParameter(parameters, name, value.Value ? "true" : "false");
        }

        private static EmbyLibraryView MapView(ViewDto view)
        {
            var imageTags = view.ImageTags;
            var backdropImageTags = view.BackdropImageTags;
            return new EmbyLibraryView
            {
                Id = view.Id ?? "",
                Name = view.Name ?? "",
                CollectionType = view.CollectionType ?? "",
                ThumbImageTag = imageTags != null && imageTags.TryGetValue("Thumb", out var thumb) ? thumb ?? "" : view.ParentThumbImageTag ?? "",
                PrimaryImageTag = imageTags != null && imageTags.TryGetValue("Primary", out var primary) ? primary ?? "" : "",
                BackdropImageTag = backdropImageTags != null && backdropImageTags.Count > 0 ? backdropImageTags[0] ?? "" : "",
                BannerImageTag = imageTags != null && imageTags.TryGetValue("Banner", out var banner) ? banner ?? "" : "",
                LogoImageTag = imageTags != null && imageTags.TryGetValue("Logo", out var logo) ? logo ?? "" : "",
                ThumbImageItemId = view.ParentThumbItemId ?? "",
                PrimaryImageItemId = view.PrimaryImageItemId ?? "",
                BackdropImageItemId = view.ParentBackdropItemId ?? "",
                BannerImageItemId = view.ParentBannerItemId ?? "",
                LogoImageItemId = view.ParentLogoItemId ?? ""
            };
        }

        private static EmbyHomeSection MapHomeSection(HomeSectionDto section)
        {
            var imageTags = section.ImageTags;
            var backdropImageTags = section.BackdropImageTags;

            return new EmbyHomeSection
            {
                Id = section.Id ?? "",
                Name = section.Name ?? "",
                Subtitle = section.Subtitle ?? "",
                SectionType = section.SectionType ?? "",
                CollectionType = section.CollectionType ?? "",
                ViewType = section.ViewType ?? "",
                ScrollDirection = section.ScrollDirection ?? "",
                ThumbImageTag = imageTags != null && imageTags.TryGetValue("Thumb", out var thumb) ? thumb ?? "" : section.ParentThumbImageTag ?? "",
                PrimaryImageTag = imageTags != null && imageTags.TryGetValue("Primary", out var primary) ? primary ?? "" : "",
                BackdropImageTag = backdropImageTags != null && backdropImageTags.Count > 0 ? backdropImageTags[0] ?? "" : "",
                BannerImageTag = imageTags != null && imageTags.TryGetValue("Banner", out var banner) ? banner ?? "" : "",
                LogoImageTag = imageTags != null && imageTags.TryGetValue("Logo", out var logo) ? logo ?? "" : "",
                ThumbImageItemId = section.ParentThumbItemId ?? "",
                PrimaryImageItemId = section.PrimaryImageItemId ?? "",
                BackdropImageItemId = section.ParentBackdropItemId ?? "",
                BannerImageItemId = section.ParentBannerItemId ?? "",
                LogoImageItemId = section.ParentLogoItemId ?? "",
                ParentItem = section.ParentItem == null ? new EmbyMediaItem() : MapItem(section.ParentItem)
            };
        }

        private static EmbyLiveTvChannel MapLiveTvChannel(LiveTvChannelDto channel)
        {
            var imageTags = channel.ImageTags;
            var backdropImageTags = channel.BackdropImageTags;

            return new EmbyLiveTvChannel
            {
                Id = channel.Id ?? "",
                Name = channel.Name ?? "",
                Number = channel.Number ?? "",
                ChannelType = channel.ChannelType ?? "",
                PrimaryImageTag = imageTags != null && imageTags.TryGetValue("Primary", out var primary) ? primary ?? "" : "",
                ThumbImageTag = imageTags != null && imageTags.TryGetValue("Thumb", out var thumb) ? thumb ?? "" : channel.ParentThumbImageTag ?? "",
                BackdropImageTag = backdropImageTags != null && backdropImageTags.Count > 0 ? backdropImageTags[0] ?? "" : "",
                BannerImageTag = imageTags != null && imageTags.TryGetValue("Banner", out var banner) ? banner ?? "" : "",
                CurrentProgram = channel.CurrentProgram == null ? null : MapLiveTvProgram(channel.CurrentProgram)
            };
        }

        private static EmbyLiveTvProgram MapLiveTvProgram(LiveTvProgramDto program)
        {
            var imageTags = program.ImageTags;
            var backdropImageTags = program.BackdropImageTags;
            return new EmbyLiveTvProgram
            {
                Id = program.Id ?? "",
                Name = program.Name ?? "",
                EpisodeTitle = program.EpisodeTitle ?? "",
                Overview = program.Overview ?? "",
                OfficialRating = program.OfficialRating ?? "",
                PrimaryImageTag = imageTags != null && imageTags.TryGetValue("Primary", out var primary) ? primary ?? "" : "",
                ThumbImageTag = imageTags != null && imageTags.TryGetValue("Thumb", out var thumb) ? thumb ?? "" : "",
                BackdropImageTag = backdropImageTags != null && backdropImageTags.Count > 0 ? backdropImageTags[0] ?? "" : "",
                BannerImageTag = imageTags != null && imageTags.TryGetValue("Banner", out var banner) ? banner ?? "" : "",
                RunTimeTicks = program.RunTimeTicks,
                StartDate = program.StartDate.GetValueOrDefault(),
                EndDate = program.EndDate.GetValueOrDefault(),
                IsMovie = program.IsMovie,
                IsSports = program.IsSports,
                IsNews = program.IsNews,
                IsKids = program.IsKids,
                IsSeries = program.IsSeries,
                ChannelId = program.ChannelId ?? ""
            };
        }

        private static EmbyMediaItem MapItem(ItemDto item)
        {
            var imageTags = item.ImageTags;
            var backdropImageTags = item.BackdropImageTags;
            var userData = item.UserData ?? new UserDataDto();

            return new EmbyMediaItem
            {
                Id = item.Id ?? "",
                Name = item.Name ?? "",
                Type = item.Type ?? "",
                Overview = item.Overview ?? "",
                ProductionYear = item.ProductionYear,
                RunTimeTicks = item.RunTimeTicks,
                ThumbImageTag = imageTags != null && imageTags.TryGetValue("Thumb", out var thumb) ? thumb ?? "" : item.ParentThumbImageTag ?? "",
                PrimaryImageTag = imageTags != null && imageTags.TryGetValue("Primary", out var primary) ? primary ?? "" : "",
                BackdropImageTag = backdropImageTags != null && backdropImageTags.Count > 0 ? backdropImageTags[0] ?? "" : "",
                BannerImageTag = imageTags != null && imageTags.TryGetValue("Banner", out var banner) ? banner ?? "" : "",
                LogoImageTag = imageTags != null && imageTags.TryGetValue("Logo", out var logo) ? logo ?? "" : "",
                ThumbImageItemId = item.ParentThumbItemId ?? "",
                PrimaryImageItemId = item.PrimaryImageItemId ?? "",
                BackdropImageItemId = item.ParentBackdropItemId ?? "",
                BannerImageItemId = item.ParentBannerItemId ?? "",
                LogoImageItemId = item.ParentLogoItemId ?? "",
                ParentId = item.ParentId ?? "",
                SeriesId = item.SeriesId ?? "",
                IndexNumber = item.IndexNumber,
                ParentIndexNumber = item.ParentIndexNumber,
                ChildCount = item.ChildCount,
                UserData = MapUserData(userData),
                AlbumArtist = item.AlbumArtist ?? "",
                Artists = (item.Artists ?? new List<string>()).Select(artist => artist ?? "").ToList(),
                ArtistItems = MapNamedReferences(item.ArtistItems),
                AlbumArtists = MapNamedReferences(item.AlbumArtists),
                GenreItems = MapNamedReferences(item.GenreItems),
                StudioItems = MapNamedReferences(item.Studios),
                TagItems = MapTagReferences(item.TagItems, item.Tags),
                People = (item.People ?? new List<PersonDto>()).Select(MapPerson).ToList()
            };
        }

        private static IReadOnlyList<EmbyItemReference> MapNamedReferences(List<NameIdPairDto>? references)
        {
            return (references ?? new List<NameIdPairDto>())
                .Select(reference => new EmbyItemReference
                {
                    Id = ReadJsonElementString(reference.Id),
                    Name = reference.Name ?? ""
                })
                .ToList();
        }

        private static IReadOnlyList<EmbyItemReference> MapTagReferences(
            List<NameIdPairDto>? tagItems,
            List<string>? tags)
        {
            var mapped = MapNamedReferences(tagItems).ToList();
            var existingNames = new HashSet<string>(
                mapped
                    .Select(tag => tag.Name)
                    .Where(name => !string.IsNullOrWhiteSpace(name)),
                StringComparer.OrdinalIgnoreCase);

            foreach (var tag in tags ?? new List<string>())
            {
                if (string.IsNullOrWhiteSpace(tag) || existingNames.Contains(tag))
                {
                    continue;
                }

                mapped.Add(new EmbyItemReference
                {
                    Id = "",
                    Name = tag
                });
                existingNames.Add(tag);
            }

            return mapped;
        }

        private static string ReadJsonElementString(JsonElement element)
        {
            switch (element.ValueKind)
            {
                case JsonValueKind.String:
                    return element.GetString() ?? "";
                case JsonValueKind.Number:
                    return element.GetRawText();
                default:
                    return "";
            }
        }

        private static EmbyUserData MapUserData(UserDataDto userData)
        {
            return new EmbyUserData
            {
                IsFavorite = userData.IsFavorite,
                Played = userData.Played,
                PlaybackPositionTicks = userData.PlaybackPositionTicks,
                PlayedPercentage = userData.PlayedPercentage
            };
        }

        private static EmbyPerson MapPerson(PersonDto person)
        {
            return new EmbyPerson
            {
                Id = person.Id ?? "",
                Name = person.Name ?? "",
                Role = person.Role ?? "",
                Type = person.Type ?? "",
                PrimaryImageTag = person.PrimaryImageTag ?? ""
            };
        }

        private static EmbyMediaSource MapMediaSource(
            EmbySession session,
            string itemId,
            string playbackInfoPlaySessionId,
            MediaSourceDto source)
        {
            var id = source.Id ?? "";
            var playSessionId = string.IsNullOrWhiteSpace(source.PlaySessionId)
                ? playbackInfoPlaySessionId
                : source.PlaySessionId;
            var result = new EmbyMediaSource
            {
                Id = id,
                Name = string.IsNullOrWhiteSpace(source.Name) ? id : source.Name,
                Container = source.Container ?? "",
                Bitrate = source.Bitrate,
                RunTimeTicks = source.RunTimeTicks,
                PlaySessionId = playSessionId,
                DefaultSubtitleStreamIndex = source.DefaultSubtitleStreamIndex,
                DirectStreamUrl = BuildDirectStreamUrl(session, itemId, playSessionId, source)
            };

            var streams = source.MediaStreams ?? new List<MediaStreamDto>();
            var primaryVideoStream = SelectPrimaryVideoStream(streams);
            foreach (var stream in streams)
            {
                EmbyStreamKind kind;
                if (!TryParseStreamKind(stream.Type, out kind))
                {
                    continue;
                }

                var mediaStream = new EmbyMediaStream
                {
                    Index = stream.Index,
                    Kind = kind,
                    Codec = stream.Codec ?? "",
                    Language = stream.Language ?? "",
                    ChannelLayout = stream.ChannelLayout ?? "",
                    Channels = stream.Channels,
                    DisplayTitle = string.IsNullOrWhiteSpace(stream.DisplayTitle) ? stream.Title ?? "" : stream.DisplayTitle,
                    IsTextSubtitleStream = stream.IsTextSubtitleStream,
                    VideoRange = stream.VideoRange ?? "",
                    ColorPrimaries = stream.ColorPrimaries ?? "",
                    ColorTransfer = stream.ColorTransfer ?? "",
                    ColorSpace = stream.ColorSpace ?? "",
                    IsExternal = stream.IsExternal,
                    IsDefault = stream.IsDefault,
                    IsForced = stream.IsForced,
                    RealFrameRate = stream.RealFrameRate,
                    AverageFrameRate = stream.AverageFrameRate
                };
                result.Streams.Add(mediaStream);

                if (ReferenceEquals(stream, primaryVideoStream))
                {
                    result.Width = stream.Width;
                    result.Height = stream.Height;
                    result.VideoFrameRate = SelectVideoFrameRate(mediaStream);
                    result.HdrProfile = HdrPlaybackProfileClassifier.Classify(
                        stream.VideoRange ?? "",
                        stream.ColorPrimaries ?? "",
                        stream.ColorTransfer ?? "",
                        stream.ColorSpace ?? "",
                        stream.Codec ?? "",
                        stream.DisplayTitle ?? "",
                        source.Name ?? "");
                }
            }

            if (source.Chapters != null)
            {
                result.HasChapterMetadata = true;
                foreach (var chapter in source.Chapters)
                {
                    result.Chapters.Add(new EmbyChapter
                    {
                        Name = chapter.Name ?? "",
                        StartPositionTicks = chapter.StartPositionTicks,
                        ImageTag = chapter.ImageTag ?? ""
                    });
                }
            }

            return result;
        }

        private static MediaStreamDto? SelectPrimaryVideoStream(
            IEnumerable<MediaStreamDto> streams)
        {
            return streams
                .Where(stream => string.Equals(
                    stream.Type,
                    "Video",
                    StringComparison.OrdinalIgnoreCase))
                .OrderBy(stream => IsStillImageCodec(stream.Codec) ? 1 : 0)
                .ThenByDescending(stream => stream.IsDefault == true)
                .ThenByDescending(stream =>
                    stream.RealFrameRate > 0 || stream.AverageFrameRate > 0)
                .ThenByDescending(stream => (long)stream.Width * stream.Height)
                .ThenBy(stream => stream.Index)
                .FirstOrDefault();
        }

        private static bool IsStillImageCodec(string codec)
        {
            return string.Equals(codec, "mjpeg", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(codec, "jpeg", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(codec, "png", StringComparison.OrdinalIgnoreCase);
        }

        private static double SelectVideoFrameRate(EmbyMediaStream stream)
        {
            if (stream.RealFrameRate > 0)
            {
                return stream.RealFrameRate;
            }

            return stream.AverageFrameRate > 0 ? stream.AverageFrameRate : 0;
        }

        private static bool TryParseStreamKind(string type, out EmbyStreamKind kind)
        {
            if (string.Equals(type, "Video", StringComparison.OrdinalIgnoreCase))
            {
                kind = EmbyStreamKind.Video;
                return true;
            }

            if (string.Equals(type, "Audio", StringComparison.OrdinalIgnoreCase))
            {
                kind = EmbyStreamKind.Audio;
                return true;
            }

            if (string.Equals(type, "Subtitle", StringComparison.OrdinalIgnoreCase))
            {
                kind = EmbyStreamKind.Subtitle;
                return true;
            }

            kind = default(EmbyStreamKind);
            return false;
        }

        private static string BuildDirectStreamUrl(
            EmbySession session,
            string itemId,
            string playSessionId,
            MediaSourceDto source)
        {
            if (!string.IsNullOrWhiteSpace(source.DirectStreamUrl))
            {
                var directStreamUrl = ResolveDirectStreamUrl(session, source.DirectStreamUrl);
                var server = new Uri(session.ServerUrl);
                var destination = new Uri(directStreamUrl);
                var sameOrigin = server.Scheme == destination.Scheme && server.Port == destination.Port &&
                    string.Equals(server.IdnHost, destination.IdnHost, StringComparison.OrdinalIgnoreCase);
                if ((destination.Scheme != Uri.UriSchemeHttps && !(sameOrigin && server.Scheme == Uri.UriSchemeHttp)) ||
                    destination.UserInfo.Length != 0 || directStreamUrl.Contains('\\'))
                    throw new InvalidOperationException("Unsafe media address.");
                // External CDNs must supply their own signed URL. The Emby session
                // is scoped to the exact server origin, including its port.
                if (sameOrigin && source.AddApiKeyToDirectStreamUrl && !HasQueryParameter(directStreamUrl, "api_key"))
                {
                    directStreamUrl = AppendQueryParameter(
                        directStreamUrl,
                        "api_key",
                        EscapeUriComponent(session.AccessToken));
                }

                return directStreamUrl;
            }

            var url =
                $"{session.ServerUrl.TrimEnd('/')}/Videos/{EscapeUriComponent(itemId)}/stream" +
                $"?static=true&mediaSourceId={EscapeUriComponent(source.Id ?? "")}&api_key={EscapeUriComponent(session.AccessToken)}";

            if (!string.IsNullOrWhiteSpace(source.Container))
            {
                url = AppendQueryParameter(url, "container", EscapeUriComponent(source.Container));
            }

            if (!string.IsNullOrWhiteSpace(playSessionId))
            {
                url = AppendQueryParameter(url, "PlaySessionId", EscapeUriComponent(playSessionId));
            }

            return url;
        }

        private static string ResolveDirectStreamUrl(EmbySession session, string directStreamUrl)
        {
            if (Uri.TryCreate(directStreamUrl, UriKind.Absolute, out _))
            {
                return directStreamUrl;
            }

            var baseUri = new Uri(session.ServerUrl.TrimEnd('/') + "/");
            return new Uri(baseUri, directStreamUrl).AbsoluteUri;
        }

        private static bool HasQueryParameter(string url, string name)
        {
            var queryStart = url.IndexOf('?');
            if (queryStart < 0)
            {
                return false;
            }

            var fragmentStart = url.IndexOf('#', queryStart);
            var query = fragmentStart < 0
                ? url.Substring(queryStart + 1)
                : url.Substring(queryStart + 1, fragmentStart - queryStart - 1);
            var parameters = query.Split('&');
            foreach (var parameter in parameters)
            {
                var equalsIndex = parameter.IndexOf('=');
                var parameterName = equalsIndex < 0 ? parameter : parameter.Substring(0, equalsIndex);
                if (string.Equals(parameterName, name, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        private static string AppendQueryParameter(string url, string name, string escapedValue)
        {
            var fragmentStart = url.IndexOf('#');
            var urlWithoutFragment = fragmentStart < 0 ? url : url.Substring(0, fragmentStart);
            var fragment = fragmentStart < 0 ? "" : url.Substring(fragmentStart);
            var separator = urlWithoutFragment.IndexOf('?') < 0 ? "?" : "&";
            return $"{urlWithoutFragment}{separator}{name}={escapedValue}{fragment}";
        }

        private static string EscapeUriComponent(string value)
        {
            return Uri.EscapeDataString(value);
        }

        [JsonSourceGenerationOptions(
            PropertyNameCaseInsensitive = true,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            UseStringEnumConverter = true)]
        [JsonSerializable(typeof(AuthRequestDto))]
        [JsonSerializable(typeof(AuthResponseDto))]
        [JsonSerializable(typeof(List<ItemDto>), TypeInfoPropertyName = "ItemDtoList")]
        [JsonSerializable(typeof(ItemListDto<ItemDto>), TypeInfoPropertyName = "ItemDtoItemList")]
        [JsonSerializable(typeof(ItemListDto<ViewDto>), TypeInfoPropertyName = "ViewDtoItemList")]
        [JsonSerializable(typeof(List<HomeSectionDto>), TypeInfoPropertyName = "HomeSectionDtoList")]
        [JsonSerializable(typeof(LiveTvInfoDto))]
        [JsonSerializable(typeof(ItemListDto<LiveTvChannelDto>), TypeInfoPropertyName = "LiveTvChannelDtoItemList")]
        [JsonSerializable(typeof(ItemListDto<LiveTvProgramDto>), TypeInfoPropertyName = "LiveTvProgramDtoItemList")]
        [JsonSerializable(typeof(AddToPlaylistResultDto))]
        [JsonSerializable(typeof(ItemDto))]
        [JsonSerializable(typeof(PlaybackInfoDto))]
        [JsonSerializable(typeof(UserDataDto))]
        [JsonSerializable(typeof(PlaybackProgressRequest))]
        [JsonSerializable(typeof(PlaybackSessionRequest))]
        [JsonSerializable(typeof(PlaybackProgressEvent))]
        [JsonSerializable(typeof(PlaybackPlayMethod))]
        private sealed partial class EmbyApiJsonContext : JsonSerializerContext
        {
        }

        private sealed class AuthRequestDto
        {
            public string Username { get; set; } = "";
            public string Pw { get; set; } = "";
        }

        private sealed class AuthResponseDto
        {
            public string AccessToken { get; set; } = "";
            public UserDto User { get; set; } = new UserDto();
        }

        private sealed class UserDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
        }

        private sealed class ItemListDto<T>
        {
            public List<T> Items { get; set; } = new List<T>();
            public int TotalRecordCount { get; set; }
        }

        private sealed class ViewDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string CollectionType { get; set; } = "";
            public Dictionary<string, string> ImageTags { get; set; } = new Dictionary<string, string>();
            public List<string> BackdropImageTags { get; set; } = new List<string>();
            public string PrimaryImageItemId { get; set; } = "";
            public string ParentBackdropItemId { get; set; } = "";
            public string ParentThumbItemId { get; set; } = "";
            public string ParentBannerItemId { get; set; } = "";
            public string ParentLogoItemId { get; set; } = "";
            public string ParentThumbImageTag { get; set; } = "";
        }

        private sealed class HomeSectionDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string Subtitle { get; set; } = "";
            public string SectionType { get; set; } = "";
            public string CollectionType { get; set; } = "";
            public string ViewType { get; set; } = "";
            public string ScrollDirection { get; set; } = "";
            public Dictionary<string, string> ImageTags { get; set; } = new Dictionary<string, string>();
            public List<string> BackdropImageTags { get; set; } = new List<string>();
            public string PrimaryImageItemId { get; set; } = "";
            public string ParentBackdropItemId { get; set; } = "";
            public string ParentThumbItemId { get; set; } = "";
            public string ParentBannerItemId { get; set; } = "";
            public string ParentLogoItemId { get; set; } = "";
            public string ParentThumbImageTag { get; set; } = "";
            public ItemDto? ParentItem { get; set; }
        }

        private sealed class UserDataDto
        {
            public bool IsFavorite { get; set; }
            public bool Played { get; set; }
            public long PlaybackPositionTicks { get; set; }
            public double? PlayedPercentage { get; set; }
        }

        private sealed class LiveTvInfoDto
        {
            public bool IsEnabled { get; set; }
            public List<string> EnabledUsers { get; set; } = new List<string>();
        }

        private sealed class LiveTvChannelDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string Number { get; set; } = "";
            public string ChannelType { get; set; } = "";
            public Dictionary<string, string> ImageTags { get; set; } = new Dictionary<string, string>();
            public List<string> BackdropImageTags { get; set; } = new List<string>();
            public string ParentThumbImageTag { get; set; } = "";
            public LiveTvProgramDto? CurrentProgram { get; set; }
        }

        private sealed class LiveTvProgramDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string EpisodeTitle { get; set; } = "";
            public string Overview { get; set; } = "";
            public string OfficialRating { get; set; } = "";
            public Dictionary<string, string> ImageTags { get; set; } = new Dictionary<string, string>();
            public List<string> BackdropImageTags { get; set; } = new List<string>();
            public long? RunTimeTicks { get; set; }
            public DateTimeOffset? StartDate { get; set; }
            public DateTimeOffset? EndDate { get; set; }
            public bool IsMovie { get; set; }
            public bool IsSports { get; set; }
            public bool IsNews { get; set; }
            public bool IsKids { get; set; }
            public bool IsSeries { get; set; }
            public string ChannelId { get; set; } = "";
        }

        private sealed class ItemDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string Type { get; set; } = "";
            public string Overview { get; set; } = "";
            public int? ProductionYear { get; set; }
            public long? RunTimeTicks { get; set; }
            public string ParentId { get; set; } = "";
            public string SeriesId { get; set; } = "";
            public int? IndexNumber { get; set; }
            public int? ParentIndexNumber { get; set; }
            public int? ChildCount { get; set; }
            public UserDataDto UserData { get; set; } = new UserDataDto();
            public Dictionary<string, string> ImageTags { get; set; } = new Dictionary<string, string>();
            public List<string> BackdropImageTags { get; set; } = new List<string>();
            public string PrimaryImageItemId { get; set; } = "";
            public string ParentBackdropItemId { get; set; } = "";
            public string ParentThumbItemId { get; set; } = "";
            public string ParentBannerItemId { get; set; } = "";
            public string ParentLogoItemId { get; set; } = "";
            public string ParentThumbImageTag { get; set; } = "";
            public string AlbumArtist { get; set; } = "";
            public List<string>? Artists { get; set; } = new List<string>();
            public List<NameIdPairDto>? ArtistItems { get; set; } = new List<NameIdPairDto>();
            public List<NameIdPairDto>? AlbumArtists { get; set; } = new List<NameIdPairDto>();
            public List<PersonDto> People { get; set; } = new List<PersonDto>();
            public List<NameIdPairDto>? GenreItems { get; set; } = new List<NameIdPairDto>();
            public List<NameIdPairDto>? Studios { get; set; } = new List<NameIdPairDto>();
            public List<NameIdPairDto>? TagItems { get; set; } = new List<NameIdPairDto>();
            public List<string>? Tags { get; set; } = new List<string>();
        }

        private sealed class NameIdPairDto
        {
            public JsonElement Id { get; set; }
            public string Name { get; set; } = "";
        }

        private sealed class PersonDto
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string Role { get; set; } = "";
            public string Type { get; set; } = "";
            public string PrimaryImageTag { get; set; } = "";
        }

        private sealed class AddToPlaylistResultDto
        {
            public string Id { get; set; } = "";
            public int ItemAddedCount { get; set; }
        }

        private sealed class PlaybackInfoDto
        {
            public string PlaySessionId { get; set; } = "";
            public List<MediaSourceDto> MediaSources { get; set; } = new List<MediaSourceDto>();
        }

        private sealed class MediaSourceDto
        {
            public int? DefaultSubtitleStreamIndex { get; set; }
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public string Container { get; set; } = "";
            public long Bitrate { get; set; }
            public long RunTimeTicks { get; set; }
            public string DirectStreamUrl { get; set; } = "";
            public bool AddApiKeyToDirectStreamUrl { get; set; }
            public string PlaySessionId { get; set; } = "";
            public List<MediaStreamDto> MediaStreams { get; set; } = new List<MediaStreamDto>();
            public List<ChapterDto>? Chapters { get; set; }
        }

        private sealed class MediaStreamDto
        {
            public string? Title { get; set; }
            public bool? IsTextSubtitleStream { get; set; }
            public int Index { get; set; }
            public string Type { get; set; } = "";
            public string Codec { get; set; } = "";
            public string Language { get; set; } = "";
            public string ChannelLayout { get; set; } = "";
            public int Channels { get; set; }
            public string DisplayTitle { get; set; } = "";
            public bool IsExternal { get; set; }
            public bool? IsDefault { get; set; }
            public bool? IsForced { get; set; }
            public int Width { get; set; }
            public int Height { get; set; }
            public double RealFrameRate { get; set; }
            public double AverageFrameRate { get; set; }
            public string VideoRange { get; set; } = "";
            public string ColorPrimaries { get; set; } = "";
            public string ColorTransfer { get; set; } = "";
            public string ColorSpace { get; set; } = "";
        }

        private sealed class ChapterDto
        {
            public string Name { get; set; } = "";
            public long StartPositionTicks { get; set; }
            public string ImageTag { get; set; } = "";
        }
    }
}
