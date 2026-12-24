import { Form, Head } from '@inertiajs/react';
import { ArrowRight, Terminal } from 'lucide-react';
import { Alert, Brand } from '../components/Console';
import { WorldArt } from '../components/WorldArt';
export default function Login() {
    return (
        <div className="bench login">
            <Head title="Sign in · AgentBench" />
            <main className="auth">
                <Brand />
                <div>
                    <h1>Operator sign in</h1>
                    <p>Manage local worlds and inspect your agent’s actions.</p>
                </div>
                <Form action="/login" method="post" className="stack">
                    {({ errors, processing }) => (
                        <>
                            <label>
                                Email
                                <input
                                    type="email"
                                    name="email"
                                    autoComplete="username"
                                    required
                                    placeholder="you@company.com"
                                />
                            </label>
                            <label>
                                Password
                                <input type="password" name="password" autoComplete="current-password" required />
                            </label>
                            <Alert error={Object.values(errors).join(' ')} />
                            <button className="btn primary large" disabled={processing}>
                                {processing ? 'Signing in…' : 'Sign in'}
                                <ArrowRight />
                            </button>
                        </>
                    )}
                </Form>
                <div className="setup">
                    <p>First time here? Create a local operator in your terminal.</p>
                    <code>
                        <Terminal />
                        cargo run -- worlds:operator
                    </code>
                </div>
            </main>
            <aside className="auth-scene">
                <div className="city">
                    <WorldArt name="support" />
                    <WorldArt name="inventory" />
                    <WorldArt name="bank" />
                    <WorldArt name="shop commerce" />
                </div>
            </aside>
        </div>
    );
}
