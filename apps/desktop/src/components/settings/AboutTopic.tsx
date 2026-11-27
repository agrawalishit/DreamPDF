import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../../lib/fileAccess';
import { checkForUpdate, installUpdate } from '../../lib/updates';
import { useStore } from '../../store';
import { Mark } from '../AboutDialog';
import { Button } from '../ui';
import { Card, Hl, Row } from './Rows';

export const SOURCE_URL = 'https://github.com/agrawalishit/DreamPDF';

/**
 * Opens the project page in the browser. The installed app has no general way to open links
 * yet (`open_website` is asked for), so until it has, the link is copied instead.
 */
async function openSource(toast: (kind: 'info' | 'error', text: string) => void) {
  if (!isTauri()) {
    window.open(SOURCE_URL, '_blank', 'noopener');
    return;
  }
  try {
    await invoke('open_website');
  } catch {
    try {
      await navigator.clipboard.writeText(SOURCE_URL);
      toast('info', 'Link copied. Paste it into your browser to see the code.');
    } catch {
      toast('info', `The code is at ${SOURCE_URL}`);
    }
  }
}

function useVersion() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    if (isTauri()) getVersion().then(setVersion, () => {});
  }, []);
  return version;
}

/** The name, version and the promise about files. */
export function VersionRow() {
  const version = useVersion();
  return (
    <div data-row="version" className="flex scroll-my-6 items-center gap-4 px-4 first:rounded-t-xl last:rounded-b-xl py-4">
      <Mark className="size-12 rounded-2xl text-xl" />
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-ink">DreamPDF</p>
        <p className="text-[13px] text-ink-muted tabular-nums">
          <Hl text={version ? `Version ${version}` : 'Browser version'} />
        </p>
        <p className="mt-1 text-xs text-ink-muted">Read, mark up and change PDFs. Your files never leave this computer.</p>
      </div>
    </div>
  );
}

/** A check now, or the update that's waiting. */
export function UpdatesRow() {
  const update = useStore((s) => s.update);
  const [status, setStatus] = useState<'idle' | 'checking' | 'latest' | 'failed'>('idle');
  const installed = isTauri();
  const checkNow = async () => {
    setStatus('checking');
    try {
      setStatus((await checkForUpdate()) ? 'idle' : 'latest');
    } catch {
      setStatus('failed');
    }
  };
  const said = {
    idle: undefined,
    checking: 'Checking…',
    latest: 'You have the latest version.',
    failed: "Couldn't reach GitHub. Are you online?",
  }[status];
  return (
    <Row
      id="updates"
      label="Check for updates"
      help={update ? `Version ${update.version} is ready to install.` : (said ?? 'Only the check goes online.')}
      why={installed ? undefined : 'Only in the installed app.'}
      control={
        update ? (
          <Button variant="primary" onClick={() => installUpdate()}>
            Update to {update.version}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={!installed || status === 'checking'}
            why={installed ? 'Checking…' : 'Only in the installed app'}
            onClick={checkNow}
          >
            Check now
          </Button>
        )
      }
    />
  );
}

export function LicenceRow() {
  const toast = useStore((s) => s.toast);
  return (
    <Row
      id="licence"
      label="Licence and source code"
      help="Free and open source, under the MIT licence."
      control={
        <Button variant="outline" tip={SOURCE_URL} onClick={() => openSource(toast)}>
          See the code on GitHub
        </Button>
      }
    />
  );
}

export function AboutTopic() {
  return (
    <Card>
      <VersionRow />
      <UpdatesRow />
      <LicenceRow />
    </Card>
  );
}
