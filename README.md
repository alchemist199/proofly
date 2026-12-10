# Proofly

Proofly is a Web3 quest platform on Gno.land. Creators publish quests with a real reward pool. Proofers prove they finished the tasks. Winners are drawn on-chain.

Live site: https://proofly-gno.vercel.app

## How it works

A creator fills in one form, deposits the reward pool, and pays a flat $15 platform fee. The quest goes live right away, no approval queue.

A proofer connects an Adena wallet and works through the quest list. Website visits and Discord joins verify automatically. Custom tasks go to the creator for review. Once every task is verified, the proofer pays a 1 GNOT raffle fee and joins the draw.

The draw runs on-chain in the proofly3 realm on Gno.land. Winners have 14 days to claim their share.

## Rewards

Quests can pay out in GNOT, USDC, USDT, or whitelist spots. The claim follows the reward: GNOT rewards are claimed in GNOT, stablecoin rewards in the same stablecoin.

Proofers who stake 500 GNOT skip the raffle fee on every quest.

### Fees at a glance

| Fee | Amount |
|---|---|
| Platform fee, creator, per quest | $15 flat |
| Raffle fee, proofer, per quest join | 1 GNOT |
| Stake to skip the raffle fee | 500 GNOT |
| Claim window for winners | 14 days |

## Why no X quest verification yet

X follow verification is built and the login flow is ready, but X charges for API access, so a live check would cost money on every verification. Discord verification is free, so the demo ships with Discord first. The X code stays in the repo, ready to switch on once API credits are topped up.

## Tech

- Next.js 16, React 19, TypeScript, Tailwind CSS v4
- Prisma and Postgres
- Gno.land realm (Gno), Adena wallet
- Base Sepolia and Ethereum Sepolia for stablecoin rewards
- Discord OAuth and X OAuth

## Run it locally

```bash
cd web
cp .env.example .env
npm install
npx prisma generate
npx prisma db push
npx prisma db seed
npm run dev
```

The app runs on http://localhost:3000. Local dev uses a local Postgres database called questflow.

## Repo layout

- `web/` is the Next.js app
- `realm/` is the proofly3 realm (Gno), deployed at gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/proofly3
