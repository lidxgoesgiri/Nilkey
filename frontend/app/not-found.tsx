import type { Metadata } from 'next';
import { Lost } from '@/components/lost';
import { ButtonLink } from '@/components/parts';

export const metadata: Metadata = { title: 'There is nothing at this address' };

export default function NotFound() {
  return (
    <Lost title="There is nothing at this address." text="The link may be old.">
      <ButtonLink href="/demo">Go to the demo contract</ButtonLink>
    </Lost>
  );
}
