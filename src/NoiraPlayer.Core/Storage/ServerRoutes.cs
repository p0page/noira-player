using System;
using System.Collections.Generic;
using System.Linq;
using NoiraPlayer.Core.Contracts;

namespace NoiraPlayer.Core.Storage;

// Plan against a revision snapshot. The host publishes only after the new endpoint is usable.
public sealed record ServerRoutes(string Current, IReadOnlyList<Wire.ServerRoute> Items)
{
    public static string Normalize(string? address)
    {
        var value = address?.Trim() ?? "";
        if (value.Length is 0 or > 2048 || value.Any(char.IsWhiteSpace) ||
            value.IndexOfAny(['\\', '?', '#', '@']) >= 0 ||
            !Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https") || uri.Host.Length == 0 ||
            uri.UserInfo.Length != 0 || uri.Port == 0)
            throw new RouteProblem("route-address");
        return uri.AbsoluteUri.TrimEnd('/');
    }

    public ServerRoutes Change(Wire.ServerChange change)
    {
        var routes = Items.ToList();
        var current = Current;
        var index = routes.FindIndex(r => r.Id == change.RouteId);
        if (change.Action != "route-add" && index < 0) throw new RouteProblem("server-changed");
        switch (change.Action)
        {
            case "route-add":
            case "route-edit":
                var url = Normalize(change.RouteUrl);
                var alias = change.Alias?.Trim() ?? "";
                if (alias.Length > 64 || alias.Any(char.IsControl)) throw new RouteProblem("server-name");
                bool add = change.Action == "route-add";
                if (routes.Where((_, i) => add || i != index).Any(r => Normalize(r.Url) == url))
                    throw new RouteProblem("route-duplicate");
                var route = new Wire.ServerRoute
                {
                    Id = add ? Guid.NewGuid().ToString("N") : routes[index].Id,
                    Url = !add && Normalize(routes[index].Url) == url ? routes[index].Url : url,
                    Alias = alias
                };
                if (add) routes.Add(route);
                else
                {
                    if (routes[index].Url == current) current = route.Url;
                    routes[index] = route;
                }
                break;
            case "route-remove":
                if (routes.Count == 1) throw new RouteProblem("route-last");
                if (routes[index].Url == current)
                    current = routes.SingleOrDefault(r => r.Id == change.ReplacementId && r.Id != change.RouteId)?.Url
                        ?? throw new RouteProblem("route-replacement");
                routes.RemoveAt(index);
                break;
            case "route-select":
                current = routes[index].Url;
                break;
            default: throw new RouteProblem("invalid-action");
        }
        return new ServerRoutes(current, routes);
    }
}

public sealed class RouteProblem(string code) : Exception(code);
