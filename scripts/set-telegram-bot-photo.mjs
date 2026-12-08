#!/usr/bin/env node

/**
 * Script to set Telegram bot profile photo
 * 
 * Usage:
 *   node scripts/set-telegram-bot-photo.mjs <image-url>
 * 
 * Example:
 *   node scripts/set-telegram-bot-photo.mjs https://example.com/logo.jpg
 *   node scripts/set-telegram-bot-photo.mjs ./assets/bot-avatar.png
 */

import { readFile } from 'fs/promises';
import { resolve } from 'path';

class TelegramClient {
  constructor(botToken) {
    this.baseUrl = `https://api.telegram.org/bot${botToken}`;
  }

  async setMyProfilePhoto(photo) {
    const formData = new FormData();
    formData.append('photo', photo);

    const response = await fetch(`${this.baseUrl}/setMyProfilePhoto`, {
      method: 'POST',
      body: formData,
    });

    const result = await response.json();
    return { ok: result.ok, error: result };
  }
}

async function setProfilePhoto(botToken, imagePath) {
  try {
    const client = new TelegramClient(botToken);
    
    let imageBlob;
    
    if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
      // Handle URL
      console.log(`Fetching image from: ${imagePath}`);
      const response = await fetch(imagePath);
      if (!response.ok) {
        throw new Error(`Failed to fetch image: ${response.status}`);
      }
      imageBlob = await response.blob();
    } else {
      // Handle local file
      const fullPath = resolve(imagePath);
      console.log(`Reading local file: ${fullPath}`);
      const buffer = await readFile(fullPath);
      imageBlob = new Blob([buffer]);
    }
    
    // Validate size
    if (imageBlob.size > 10 * 1024 * 1024) {
      throw new Error('Image must be less than 10MB');
    }
    
    console.log(`Setting profile photo (${(imageBlob.size / 1024).toFixed(1)}KB)...`);
    const result = await client.setMyProfilePhoto(imageBlob);
    
    if (!result.ok) {
      throw new Error(result.error?.description || 'Failed to set profile photo');
    }
    
    console.log('✅ Bot profile photo updated successfully!');
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

// Main execution
const args = process.argv.slice(2);
const imagePath = args[0];

if (!imagePath) {
  console.error('Usage: node set-telegram-bot-photo.mjs <image-url-or-path>');
  console.error('');
  console.error('Examples:');
  console.error('  node set-telegram-bot-photo.mjs https://example.com/logo.jpg');
  console.error('  node set-telegram-bot-photo.mjs ./assets/bot-avatar.png');
  process.exit(1);
}

const botToken = process.env.TELEGRAM_BOT_TOKEN;
if (!botToken) {
  console.error('❌ TELEGRAM_BOT_TOKEN environment variable is required');
  process.exit(1);
}

setProfilePhoto(botToken, imagePath);