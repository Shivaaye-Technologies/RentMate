import { androidDownload, type AndroidDownload as Download } from "../androidRelease";

function currentDownload(): Download {
  const origin = typeof window === "undefined" ? undefined : window.location.origin;
  return androidDownload(import.meta.env, origin);
}

/** "Download the Android app": the official link when a verified release exists, otherwise "coming soon". */
export function AndroidDownload({ download = currentDownload() }: { download?: Download }) {
  return (
    <section className="panel android-download" aria-labelledby="android-download-title">
      <h2 id="android-download-title" className="display-sm">
        RentMate for Android
      </h2>
      {download.kind === "play" ? (
        <>
          <p>Same account, same bookings, wallet and chats as the website.</p>
          <a className="btn" href={download.url} target="_blank" rel="noopener noreferrer">
            Get it on Google Play
          </a>
        </>
      ) : download.kind === "apk" ? (
        <>
          <p>Same account, same bookings, wallet and chats as the website.</p>
          <a className="btn" href={download.url} download rel="noopener">
            Download Android app (v{download.version})
          </a>
          <details>
            <summary className="small">How to install safely</summary>
            <ol className="small">
              <li>
                Download only from this page. RentMate never sends APK files by chat, email or WhatsApp.
              </li>
              <li>
                Android will ask you to allow installs from your browser ("unknown sources"). Allow it for
                this install only, then turn it off again in Settings.
              </li>
              <li>
                Optional check: the file's SHA-256 must be <code className="hash">{download.sha256}</code>.
              </li>
              <li>Android 8.0 or newer. You must be 18 or older to use RentMate.</li>
            </ol>
          </details>
        </>
      ) : (
        <p className="muted">
          Android app coming soon. Until it is published, use RentMate here on the website; your account will
          work in the app too.
        </p>
      )}
    </section>
  );
}
