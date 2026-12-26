namespace NoiraPlayer.Core.Playback
{
    public enum PlaybackOverlayShortcut
    {
        Accept,
        Cancel,
        More,
        Pointer,
        Reveal,
        ToggleControls,
        SkipBack,
        SkipForward
    }

    public enum PlaybackOverlayInputAction
    {
        None,
        ShowOverlay,
        ShowMore,
        CloseMore,
        HideOverlay,
        GoBack,
        ConfirmSeekPreview,
        CancelSeekPreview,
        ActivateFocusedControl,
        ActivateDrawerControl,
        TogglePlayback,
        SkipBack,
        SkipForward
    }

    public static class PlaybackOverlayInputPolicy
    {
        public static PlaybackOverlayInputAction Decide(
            PlaybackOverlayShortcut shortcut,
            bool seekPreviewActive,
            bool moreVisible,
            bool overlayVisible,
            bool preferBackWhenOverlayVisible = false)
        {
            switch (shortcut)
            {
                case PlaybackOverlayShortcut.ToggleControls:
                    if (moreVisible) return PlaybackOverlayInputAction.CloseMore;
                    return overlayVisible ? PlaybackOverlayInputAction.HideOverlay : PlaybackOverlayInputAction.ShowOverlay;

                case PlaybackOverlayShortcut.Accept:
                    if (seekPreviewActive)
                    {
                        return PlaybackOverlayInputAction.ConfirmSeekPreview;
                    }

                    if (moreVisible) return PlaybackOverlayInputAction.ActivateDrawerControl;
                    return overlayVisible
                        ? PlaybackOverlayInputAction.ActivateFocusedControl
                        : PlaybackOverlayInputAction.TogglePlayback;

                case PlaybackOverlayShortcut.SkipBack:
                case PlaybackOverlayShortcut.SkipForward:
                    if (moreVisible || seekPreviewActive)
                    {
                        return PlaybackOverlayInputAction.None;
                    }
                    return shortcut == PlaybackOverlayShortcut.SkipBack
                        ? PlaybackOverlayInputAction.SkipBack
                        : PlaybackOverlayInputAction.SkipForward;

                case PlaybackOverlayShortcut.Cancel:
                    if (overlayVisible && !moreVisible) return PlaybackOverlayInputAction.HideOverlay;
                    if (seekPreviewActive)
                    {
                        return PlaybackOverlayInputAction.CancelSeekPreview;
                    }

                    if (moreVisible)
                    {
                        return PlaybackOverlayInputAction.CloseMore;
                    }

                    return PlaybackOverlayInputAction.GoBack;

                case PlaybackOverlayShortcut.More:
                    return PlaybackOverlayInputAction.ShowMore;

                case PlaybackOverlayShortcut.Reveal:
                case PlaybackOverlayShortcut.Pointer:
                    return overlayVisible
                        ? PlaybackOverlayInputAction.None
                        : PlaybackOverlayInputAction.ShowOverlay;

                default:
                    return PlaybackOverlayInputAction.None;
            }
        }

        // The native drop-down owns navigation, selection and dismissal until it closes.
        public static bool CanHandlePageInput(bool moreVisible, bool comboBoxOpen) =>
            !moreVisible || !comboBoxOpen;

        public static bool ShouldRouteFocusedControlInput(
            bool moreVisible,
            bool seekPreviewActive)
        {
            return moreVisible && !seekPreviewActive;
        }

        public static bool ShouldRouteMoreDrawerComboBoxDirectionalInput(
            bool moreVisible,
            bool seekPreviewActive,
            bool comboBoxOpen,
            bool verticalNavigation)
        {
            return moreVisible &&
                !seekPreviewActive &&
                !comboBoxOpen &&
                verticalNavigation;
        }

        public static bool ShouldRouteHandledShortcutInput(
            PlaybackOverlayShortcut shortcut,
            bool seekPreviewActive,
            bool moreVisible,
            bool moreDrawerComboBoxOpen,
            bool previewOwnsAccept = false)
        {
            if (moreDrawerComboBoxOpen)
            {
                return false;
            }

            if (seekPreviewActive)
            {
                return shortcut == PlaybackOverlayShortcut.Accept ||
                    shortcut == PlaybackOverlayShortcut.Cancel;
            }

            // An already handled Accept must belong to this page at key-down.
            // The picker may already have closed and focus may have moved.
            if (shortcut == PlaybackOverlayShortcut.Accept) return previewOwnsAccept;

            return moreVisible && shortcut == PlaybackOverlayShortcut.Cancel;
        }

        public static bool ShouldKeepOverlayPinned(
            bool moreVisible,
            bool seekPreviewActive,
            bool manualDebugVisible,
            bool playbackOpeningOrBusy = false,
            bool playbackNeedsAttention = false,
            bool overlayVisible = true)
        {
            return moreVisible ||
                seekPreviewActive ||
                manualDebugVisible ||
                // A pending action can pin an existing strip, but must not reveal it.
                (playbackOpeningOrBusy && overlayVisible) ||
                playbackNeedsAttention;
        }
    }
}
