# Dumbphone File Host
A self-hostable temporary file hosting service for transferring files to old feature phones.

Public instance available at http://gtrxac.fi/fh

## How it works
Many old feature phones lack the ability to transfer files to them from a PC or smartphone via Bluetooth, USB, memory card, etc. On such devices, often the only way to load content onto them is by downloading the content via the device's built-in web browser.

DP File Host acts as a service where users can temporarily upload a file and receive a short download link which can be used to download the uploaded file onto a feature phone or similar device.

DP File Host contains some basic measures to prevent abuse - for each upload, there is a limit of 10 files totalling up to 10 MB, as well as a limit of 50 MB upload per IP address per hour. Each file expires after one hour by default, but the user can optionally choose a lower retention time (15 or 30 minutes).

## Requirements
DP File Host requires Node.js 22.5 or newer.

No database server is required - all files are stored in a local folder and the file metadata is stored in a local SQLite database with `node:sqlite`. As of writing this, `node:sqlite` is in the release candidate phase, so it should be relatively safe to use, but to avoid potential problems in the future, a driver for another DB engine can later be written using the same API.

## Setup
* Install Node.js.
* Open a terminal/command prompt in this project's folder.
* Run `npm i` to install the dependencies for the project.
* Port 3000 is used by default. To change the port number and other settings, create a `.env` file with your settings. (will be explained later)
* Run `node .` to start the server.