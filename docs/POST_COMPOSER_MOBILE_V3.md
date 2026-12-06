# Mobile post composer V3

- New and edit share a visible, outlined title and a single writing group for the rich toolbar, editor and shortcuts. The compose action header is sticky beneath the actual site header.
- Mobile settings use the browser's modal top layer and center inside `VisualViewport`; the middle scrolls independently. Confirm applies only the selected setting, while cancel, backdrop and Escape discard the tentative value. Desktop options remain inline.
- Cloud conflict never resolves implicitly. Using the cloud version explicitly reloads the editor document; keeping the local version saves the latest live form content against the returned cloud version. No changes to the post, images, schedule, permissions, or draft APIs.
- Browser matrix covers new/edit, 320/360/375/390/414/430 and desktop, light/dark, sticky positioning, cancellation/confirmation and editor content preservation. Emulated widths and WebKit are not iOS/Android/WeChat device validation. Check native keyboards and system navigation on devices when available.
