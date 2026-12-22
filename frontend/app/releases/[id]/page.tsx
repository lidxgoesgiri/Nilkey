import type { Metadata } from 'next';
import { Page } from '@/components/page';
import { EARLIER, RECORDED } from '@/lib/data';
import { LiveRelease } from './live';
import { ReleaseView } from './release';

type Props = { params: Promise<{ id: string }> };

/** The recording is part of the site. Every other release comes from the API, in the browser. */
export const generateStaticParams = () => [{ id: 'recorded' }];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const { run_id } = RECORDED.release.source;
  return { title: id === 'recorded' ? `Release from run ${run_id}` : 'Release' };
}

export default async function ReleasePage({ params }: Props) {
  const { id } = await params;
  return (
    <Page here="Releases" className="nk-app">
      <div className="nk-wrap">
        {id === 'recorded' ? (
          <ReleaseView release={RECORDED.release} recorded earlier={EARLIER} />
        ) : (
          <LiveRelease id={id} />
        )}
      </div>
    </Page>
  );
}
