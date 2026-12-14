# Market Terminal for Lively Wallpaper

A Windows wallpaper with live BTC and cryptocurrency prices, US stock quotes, candlestick charts, and global market session clocks.

## Install in Lively Wallpaper

1. On GitHub, select **Code → Download ZIP** and extract it.
2. Open PowerShell in the extracted folder and run:

   ```powershell
   Compress-Archive -LiteralPath index.html,LivelyInfo.json,LivelyProperties.json,css,js,assets -DestinationPath MarketTerminal-Lively.zip
   ```

3. Drag `MarketTerminal-Lively.zip` into Lively Wallpaper and select **Market Terminal** in the library.
4. To adjust the layout, right-click the wallpaper in Lively and select **Customize**.

Crypto prices use public market feeds. Live US stock quotes require your own API key. Choose a provider and enter your key in the wallpaper settings on your own device.
