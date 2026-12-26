using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.DependencyInjection;

// Five addresses share one session. Additional rejection endpoints never become routes.
internal sealed class Loopback : IAsyncDisposable
{
    private const string Server = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private const string User = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    private readonly WebApplication _app;
    private string _token = "";
    private int _logins, _denials, _logouts, _unexpected;
    public int PrimaryViews { get; private set; }
    public string? OfflineRoute { get; set; }
    public string Base => _app.Urls.Single();

    public Loopback()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.Services.ConfigureHttpJsonOptions(options => options.SerializerOptions.PropertyNamingPolicy = null);
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        _app = builder.Build();
        _app.Run(Serve);
    }

    public Task StartAsync() => _app.StartAsync();
    public ValueTask DisposeAsync() => _app.DisposeAsync();

    public bool Verified => _logins == 2 && _denials == 2 && _logouts == 2 && _unexpected == 0;

    private Task Serve(HttpContext context)
    {
        var req = context.Request;
        var res = context.Response;
        var token = req.Headers["X-Emby-Token"].ToString();
        var path = req.Path.Value!;
        if (path.EndsWith("/System/Info/Public"))
        {
            if (token != "" || req.Headers.ContainsKey("Authorization")) _unexpected++;
            var id = path.Split('/')[1] switch { "foreign" => "another", "unknown" => "", _ => Server };
            return res.WriteAsJsonAsync(new { Id = id, ServerName = "Fixture" });
        }
        if (path == "/main/Users/AuthenticateByName" && req.Method == "POST")
        {
            if (token != "") _unexpected++;
            _token = "synthetic-" + ++_logins;
            return res.WriteAsJsonAsync(new { User = new { Id = User, Name = "viewer" }, ServerId = Server, AccessToken = _token });
        }
        if (path.StartsWith("/foreign/") || path.StartsWith("/unknown/")) _unexpected++;
        if (token == "" || token != _token)
        {
            _denials++;
            res.StatusCode = 401;
        }
        else if (path == "/main/Sessions/Logout" && req.Method == "POST")
        {
            _token = "";
            _logouts++;
            res.StatusCode = 204;
        }
        else if (path.EndsWith("/Users/" + User + "/Views"))
        {
            if (path.Split('/')[1] == OfflineRoute)
            {
                res.StatusCode = 503;
                return Task.CompletedTask;
            }
            switch (path.Split('/')[1])
            {
                case "restricted": res.Headers["X-Application-Error-Code"] = "ParentalControl"; res.StatusCode = 401; break;
                case "forbidden": res.StatusCode = 403; break;
                case "denied": res.StatusCode = 401; break;
                default:
                    if (path.StartsWith("/main/")) PrimaryViews++;
                    return res.WriteAsJsonAsync(new { Items = new[] { new { Id = "library1", Name = "Example" } } });
            }
        }
        else { _unexpected++; res.StatusCode = 404; }
        return Task.CompletedTask;
    }
}
