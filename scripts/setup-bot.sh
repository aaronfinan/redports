#!/bin/bash
# Sets the Redports Telegram bot's profile photo from apps/web/static/logo-bot.png.
# Reads TELEGRAM_BOT_TOKEN from apps/web/.dev.vars or the environment.

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}🤖 Setting up Redports Telegram bot profile photo...${NC}"

# Load environment variables from .dev.vars
ENV_FILE="apps/web/.dev.vars"
if [ -f "$ENV_FILE" ]; then
    export $(grep -v '^#' "$ENV_FILE" | xargs)
    echo -e "${GREEN}✅ Loaded environment variables from $ENV_FILE${NC}"
else
    echo -e "${RED}❌ Environment file not found: $ENV_FILE${NC}"
    exit 1
fi

# Check for bot token
if [ -z "$TELEGRAM_BOT_TOKEN" ]; then
    echo -e "${RED}❌ TELEGRAM_BOT_TOKEN not found in environment variables${NC}"
    exit 1
fi

# Check for logo file
LOGO_PATH="apps/web/static/logo-bot.png"
if [ ! -f "$LOGO_PATH" ]; then
    echo -e "${RED}❌ Logo file not found: $LOGO_PATH${NC}"
    exit 1
fi

echo -e "${BLUE}📸 Using logo: $LOGO_PATH${NC}"

# Convert PNG to JPG (required for static profile photos)
TEMP_JPG="/tmp/redports-bot-avatar.jpg"
echo -e "${BLUE}🔄 Converting PNG to JPG format...${NC}"
magick "$LOGO_PATH" -quality 95 "$TEMP_JPG"

# Get file size for display
LOGO_SIZE=$(du -h "$TEMP_JPG" | cut -f1)
echo -e "${BLUE}📏 Logo size: $LOGO_SIZE${NC}"

# Test bot connection first
echo -e "${BLUE}🔍 Testing bot connection...${NC}"
BOT_INFO=$(curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getMe")
BOT_OK=$(echo "$BOT_INFO" | grep -o '"ok":true' || echo "")

if [ -z "$BOT_OK" ]; then
    echo -e "${RED}❌ Bot connection failed. Check your TELEGRAM_BOT_TOKEN${NC}"
    exit 1
fi

BOT_USERNAME=$(echo "$BOT_INFO" | grep -o '"username":"[^"]*"' | cut -d'"' -f4)
BOT_NAME=$(echo "$BOT_INFO" | grep -o '"first_name":"[^"]*"' | cut -d'"' -f4)
echo -e "${GREEN}✅ Connected to bot: @$BOT_USERNAME ($BOT_NAME)${NC}"

# Set the profile photo using correct InputProfilePhoto format
echo -e "${BLUE}🎨 Setting bot profile photo with new API format...${NC}"

# Use curl with proper JSON body and multipart file
RESPONSE=$(curl -s -X POST \
    -H "Content-Type: multipart/form-data" \
    -F "bot_avatar=@$TEMP_JPG" \
    -F 'photo={"type":"static","photo":"attach://bot_avatar"}' \
    "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setMyProfilePhoto")

# Clean up temp file
rm -f "$TEMP_JPG"

# Check if the request was successful
SUCCESS=$(echo "$RESPONSE" | grep -o '"ok":true' || echo "")

if [ -n "$SUCCESS" ]; then
    echo ""
    echo -e "${GREEN}🎉 Success! Your @$BOT_USERNAME now has a profile photo!${NC}"
    echo ""
    echo -e "${YELLOW}✨ Users will see your red 'R' logo when:${NC}"
    echo -e "   ${YELLOW}• Starting conversations with the bot${NC}"
    echo -e "   ${YELLOW}• Viewing the bot in their chat list${NC}"
    echo -e "   ${YELLOW}• Receiving messages from the bot${NC}"
    echo ""
    echo -e "${BLUE}🔗 Test your bot: https://t.me/$BOT_USERNAME${NC}"
else
    echo -e "${RED}❌ Failed to set profile photo${NC}"
    echo -e "${YELLOW}Response: $RESPONSE${NC}"
    exit 1
fi