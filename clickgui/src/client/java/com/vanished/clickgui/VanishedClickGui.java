package com.vanished.clickgui;

import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.Identifier;

public final class VanishedClickGui implements ClientModInitializer {
    private static KeyMapping openMenu;

    @Override
    public void onInitializeClient() {
        ClientFeatures.register();
        KeyMapping.Category category = KeyMapping.Category.register(
            Identifier.fromNamespaceAndPath("vanished_clickgui", "main")
        );
        openMenu = KeyMappingHelper.registerKeyMapping(new KeyMapping(
            "key.vanished_clickgui.open_menu",
            InputConstants.Type.KEYBOARD,
            344,
            category
        ));

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            while (openMenu.consumeClick()) {
                if (client.player != null && client.gui.screen() == null) {
                    client.gui.setScreen(new VanishedClickGuiScreen());
                } else if (client.gui.screen() instanceof VanishedClickGuiScreen) {
                    client.gui.setScreen(null);
                }
            }
        });
    }

    private VanishedClickGui() {}
}
