package com.vanished.clickgui;

import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.ResourceLocation;

public final class VanishedClickGui implements ClientModInitializer {
    private static KeyMapping openMenu;

    @Override
    public void onInitializeClient() {
        KeyMapping.Category category = KeyMapping.Category.register(
            ResourceLocation.fromNamespaceAndPath("vanished_clickgui", "main")
        );
        openMenu = KeyMappingHelper.registerKeyMapping(new KeyMapping(
            "key.vanished_clickgui.open_menu",
            InputConstants.Type.KEYBOARD,
            344,
            category
        ));

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            while (openMenu.consumeClick()) {
                if (client.player != null && client.screen == null) {
                    client.setScreen(new VanishedClickGuiScreen());
                } else if (client.screen instanceof VanishedClickGuiScreen) {
                    client.setScreen(null);
                }
            }
        });
    }

    private VanishedClickGui() {}
}
