import { isNativeApp } from './nativePlatform';

/** Browser print popup, or the native print sheet inside the iOS app. */
export function printHtmlDocument(html) {
  if (isNativeApp()) {
    printHtmlNative(html).catch((err) => {
      console.warn('[print] native print failed', err);
    });
    return;
  }

  const win = window.open('', '_blank', 'width=900,height=760');
  if (win) {
    win.document.write(html);
    win.document.close();
  }
}

async function printHtmlNative(html) {
  try {
    const { Printer } = await import('@capgo/capacitor-printer');
    await Printer.printHtml({ name: 'AllDent PDR', html });
    return;
  } catch (err) {
    console.warn('[print] printer plugin unavailable', err);
  }

  const { Directory, Encoding, Filesystem } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const path = `alldent-${Date.now()}.html`;
  await Filesystem.writeFile({
    path,
    data: html,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  const { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
  await Share.share({
    title: 'AllDent PDR',
    text: 'Print or share this document',
    url: uri,
    dialogTitle: 'Print or share',
  });
}
