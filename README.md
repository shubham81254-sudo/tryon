# Tryon

This repository contains the Tryon project in the `Tryon/` folder. The root `npm start` command launches that app.

## Run locally

1. Install Node.js 18 or newer.
2. From the repository root, run `npm install` then `npm start`. You can also run `npm start` from `Tryon/`.
3. Open <http://localhost:3000> and allow camera access.
4. Enter your iKawn API key in **API Settings** on the page. The key is kept in the tab and sent to the local server to create a session; it is not saved in `.env`.

The `hosted-copy/` folder contains the hosted site source and build script.

Do not commit `.env` files, API keys, `node_modules`, generated `dist` files, or local Site checkout data.
