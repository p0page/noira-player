using NoiraPlayer.Core.Input;
using Xunit;

namespace NoiraPlayer.Core.Tests.Input;

public sealed class InputPaneLayoutTests
{
    [Theory]
    [InlineData(37, 17)]
    [InlineData(74, 35)]
    [InlineData(65, 35)]
    [InlineData(148, 69)]
    public void Text_and_hint_share_the_field_center_at_each_scale(double height, double line)
    {
        var inset = InputPaneLayout.CenteredTextInset(height, line);
        Assert.Equal(height / 2, inset + line / 2);
        Assert.Equal(0, InputPaneLayout.CenteredTextInset(height, height + 2));
    }

    [Theory]
    [InlineData(540, 0.40)]
    [InlineData(720, 0.50)]
    [InlineData(1080, 0.55)]
    [InlineData(2160, 0.65)]
    public void Docked_keyboard_keeps_each_login_row_and_its_label_visible(double height, double covered)
    {
        var keyboardTop = height * (1 - covered);
        var fieldHeight = height * 74 / 1080;
        foreach (var y in new[] { .24, .41, .54, .67 })
        {
            var top = height * y;
            var lift = InputPaneLayout.GetLift(height, top, fieldHeight, keyboardTop);
            Assert.NotNull(lift);
            Assert.True(top - lift - fieldHeight * .7 >= height * .05);
            Assert.True(top - lift + fieldHeight <= keyboardTop);
            if (top + fieldHeight * 1.35 <= keyboardTop) Assert.Equal(0d, lift);
        }
    }

    [Fact]
    public void No_occlusion_or_insufficient_space_defers_to_system()
    {
        Assert.Null(InputPaneLayout.GetLift(1080, 715, 74, 0));
        Assert.Null(InputPaneLayout.GetLift(1080, 715, 74, 100));
        Assert.Equal(0d, InputPaneLayout.GetLift(1080, 120, 74, 540));
        Assert.Equal(661d, InputPaneLayout.GetLift(1080, 715, 74, 128));
    }
}
