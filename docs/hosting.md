# Private team servers

Run a separate Compose project per team on a Docker host you control. Each gets a private network, a PostgreSQL volume, an application key and a loopback port. GitHub Pages serves only the public website. No credentials or simulation histories belong there.

```bash
export BENCH_TEAM=payments BENCH_PORT=18400
./launch
./launch operator
```

Run from a terminal on the host with Docker Compose v2 or later, OpenSSL and curl. Keep the same team name and port for subsequent commands. The first launch prompts for the first operator. Run the operator command for each additional member with their own email and password. Store the one-time token securely. Reusing an email starts token rotation.

For remote access, use an existing authenticated SSH account. Forward the same port and open http://127.0.0.1:18400/worlds locally. Replace the example SSH destination.

```bash
ssh -N -L 127.0.0.1:18400:127.0.0.1:18400 user@your-host
```

Use a trusted host. Loopback is reachable by other processes on that host. Give team members tunnel access only where appropriate. Docker administrators can access all data. For mutually untrusted teams use separate machines.

## Share a private design

The owner controls each running world. Save its starting design to the library. Review all fields and remove sensitive data, then publish to the instance marketplace. A teammate can copy the definition and start their own isolated world. Unpublishing leaves existing copies intact. Live worlds are single-owner. This setup shares templates and scenarios within a team.

## Operations

- Run `./launch logs` to inspect startup failures and `./launch stop` to stop the stack while preserving the volume. Run `./launch` to rebuild, apply migrations and restart.
- Back up the database and the matching ignored `deploy/.payments.env` separately and securely before upgrading. Preserve the application key. Never commit those files or publish a Docker volume.
- Use dedicated credentials for test dependencies. Keep the HTTP listener private. The launcher does not provision HTTPS, centralized identity, managed backups or a hosted SaaS account.
