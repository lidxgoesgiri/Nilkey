import Form from 'next/form';
import type { ComponentProps, Ref } from 'react';
import { Button, Why } from './parts';

type Props = {
  label: string;
  why?: string;
  input?: Ref<HTMLInputElement>;
} & Pick<ComponentProps<'form'>, 'onSubmit' | 'onChange' | 'children'>;

/** Asks for a repository and goes to the page that reads its workflows. That page handles the form itself. */
export const AskRepo = ({ label, why, input, children, ...form }: Props) => (
  <search>
    <Form className="nk-ask" action="/check" noValidate {...form}>
      <div className={why ? 'nk-field is-bad' : 'nk-field'}>
        <label htmlFor="repo">{label}</label>
        <p className="help" id="repo-h">
          owner/name, or its address on GitHub. It has to be public.
        </p>
        <div className="row">
          <input
            ref={input}
            id="repo"
            name="repo"
            required
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="go"
            aria-invalid={why ? true : undefined}
            aria-describedby={why ? 'repo-h repo-w' : 'repo-h'}
          />
          <Button type="submit">Check</Button>
        </div>
        <div className="live" aria-live="polite">
          {why && (
            <Why key={why} id="repo-w">
              {why}
            </Why>
          )}
        </div>
      </div>
      {children}
    </Form>
  </search>
);
