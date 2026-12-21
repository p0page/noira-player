using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using NoiraPlayer.App.Web;
using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class GamepadWebReplayTests
{
    [Fact]
    public void Physical_Readings_Through_Host_Wire_Protocol()
    {
        long now = 0;
        GamepadPhysicalState reading = default;
        var stick = new GamepadInputNormalizerState();
        var events = new List<JsonElement>();
        var failures = new List<Exception>();
        GamepadInputPump<int>? pump = null;
        var router = new GlobalInputRouter(() => pump!.Reset(), (_, error) => failures.Add(error));
        pump = new GamepadInputPump<int>(_ => stick.Normalize(reading, now), () => now,
            router.Dispatch, failure => failures.Add(failure.Error));
        pump.Start();
        using var registration = router.Register(InputContext.BrowseWeb, input =>
            events.Add(JsonSerializer.Deserialize<JsonElement>(WebHostInputMessageSerializer.Serialize(input))));
        void Poll(long t, double x = 0, double y = 0, bool left = false, bool right = false)
        {
            now = t;
            reading = new GamepadPhysicalState(false, false, left, right, false, false, false, false, x, y);
            pump.Poll([1]);
        }

        Poll(0);
        Poll(16, .86);
        Poll(32, .38, .61); // a single weak off-axis sample, not an upward push
        Poll(48);
        Poll(64, -.57);
        Poll(80);
        Poll(128, .91);
        Poll(208, .57, .83, right:true); // Same direction takes over without resetting the stick latch.
        Poll(256, .57, .83);
        Poll(336, .83, .57);
        Poll(384, .83, .57);
        Poll(512, .46);
        Poll(528, .91);
        Poll(648, .91);
        Poll(664);
        Poll(720, left:true);
        Poll(1120, left:true);
        Poll(1240, left:true);
        Poll(1256);
        Poll(1350, -.9);
        Poll(1398);
        pump.Stop();

        Assert.Empty(failures);
        long[] times = [16,48,128,528,648,664,720,1120,1240,1256,1350,1398];
        string[] phases = ["pressed","released","pressed","repeated","repeated","released",
            "pressed","repeated","repeated","released","pressed","released"];
        Assert.Equal(times.Length, events.Count);
        for (int i = 0; i < events.Count; i++)
        {
            var message = events[i];
            Assert.Equal("host.input", message.GetProperty("type").GetString());
            Assert.Equal("gamepad", message.GetProperty("source").GetString());
            Assert.Equal(i + 1, message.GetProperty("sequence").GetInt32());
            Assert.Equal(times[i], message.GetProperty("timestamp").GetInt64());
            Assert.Equal(i < 6 ? "moveRight" : "moveLeft", message.GetProperty("command").GetString());
            Assert.Equal(phases[i], message.GetProperty("phase").GetString());
            Assert.Equal(i is < 6 or >= 10 ? "stick" : null,
                message.TryGetProperty("control", out var control) ? control.GetString() : null);
        }
        if (Environment.GetEnvironmentVariable("NOIRA_GAMEPAD_REPLAY") is { Length: > 0 } output)
        {
            using var stream = File.Open(output, FileMode.CreateNew, FileAccess.Write);
            JsonSerializer.Serialize(stream, events);
        }
    }
}
