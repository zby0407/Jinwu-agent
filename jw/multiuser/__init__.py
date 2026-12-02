"""Multi-user gateway for JW server deployments.

The gateway is the single entry point of a multi-user JW installation. It
authenticates users against an external OIDC identity provider (Rauthy by
default), spawns an isolated runtime process pair per user (Python agent
runtime + Next.js webui server, each with private HOME/data/config/workspace
directories) and reverse-proxies traffic to the owning user's processes.

The agent runtime itself stays single-user internally; isolation comes from
process and filesystem boundaries, not from invasive multi-tenancy refactors.

Named ``multiuser`` rather than ``gateway`` because ``jw.gateway`` is the
agent's pre-existing graph-gateway package.
"""
