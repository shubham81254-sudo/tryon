# My Try-On Mirror

## Run it
1. Install Node.js 18 or newer from https://nodejs.org
2. Start with `PROVIDER=ikawn` in `.env`; enter your iKawn API key in the page's API Settings.
3. In the VS Code terminal, inside this folder:

       npm install
       npm start

4. Open http://localhost:3000 in Chrome and allow the camera.

## Check Decart credits locally

Run `npm run credits` in this project's VS Code terminal. Paste a Decart API key
and press Enter; the key stays hidden and is not saved. Press Enter without a key
to check `DECART_API_KEY` from this folder's `.env`. You can check another key at
the next prompt, or type `q` / press Ctrl+C to quit.

This only reads the credit balance. It does not start video generation or change
the local server, hosted copy, or online website. Keys belonging to the same
account usually share a balance; a key with a credit cap reports its remaining allowance.

## Choosing a service (in `.env`)
`PROVIDER=ikawn`   live video try-on (enter the key in the page's API Settings)
`PROVIDER=decart`  legacy live video try-on (needs DECART_API_KEY)
`PROVIDER=fal`     still-photo try-on on fal.ai (needs FAL_KEY)
`PROVIDER=custom`  any still-photo API that takes a person picture and a garment picture

After you change `.env`, stop the server (Ctrl+C) and run `npm start` again.

## Using your own API (PROVIDER=custom)
It works with APIs that:
- accept a person picture and a garment picture in one request, and
- answer with the finished picture straight away (a picture, a link, or base64).

It does not work with live-video services, or with services that make you wait and ask
again for the result (job ids). Those need their own code.

Settings (copy them from the service's documentation):
- CUSTOM_URL            the address to send the request to
- CUSTOM_AUTH_HEADER    name of the key header, for example Authorization or x-api-key
- CUSTOM_AUTH_VALUE     the value, for example Bearer abc123
- CUSTOM_BODY           json (default) or multipart
- CUSTOM_PERSON_FIELD   the field name for the person picture
- CUSTOM_GARMENT_FIELD  the field name for the garment picture
- CUSTOM_PROMPT_FIELD   optional field name for a text description
- CUSTOM_IMAGE_FORMAT   datauri (default) or base64 (raw base64 without the data: start)
- CUSTOM_EXTRA_JSON     optional fixed fields, like {"category":"upper_body"}
- CUSTOM_RESULT_PATH    where the picture is in the reply, like data.image.url

If the picture is not found, the page shows the first part of the service's reply
so you can fix CUSTOM_RESULT_PATH.

Always follow the terms of the service you use, including any labels it adds to pictures.

## Putting it online (to get a link)
1. Put this folder on GitHub (the `.env` file is NOT uploaded, which is what you want).
2. On a hosting service such as Render: New > Web Service > pick your GitHub repo.
   Build command: `npm install`    Start command: `npm start`
3. In the service's Environment settings, add the same settings you have in `.env`
   (PROVIDER, the key for your provider, and so on).
4. Also add `ACCESS_CODE` with a password of your choice. Without it, anyone who finds
   the link can use your credits. Visitors are asked for the code once.
5. The service gives you a link that starts with https:// and works on phones and laptops.
   The camera only works on https:// links.
