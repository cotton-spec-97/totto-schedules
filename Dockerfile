FROM mcr.microsoft.com/playwright:v1.45.0-focal

WORKDIR /app

COPY package.json .

RUN npm install

COPY . /app

COPY totto-live-schedule-f896e3e7ae0f.json key.json

ENV GOOGLE_APPLICATION_CREDENTIALS key.json
