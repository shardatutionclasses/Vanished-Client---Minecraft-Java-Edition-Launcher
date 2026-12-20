package com.vanished.clickgui;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

public final class VanishedClickGuiScreen extends Screen {
    private static final int PURPLE = 0xFF9B5CFF;
    private static final int PANEL = 0xF0181024;
    private static final int MUTED = 0xFFB9A9C9;
    private String activeTab = "COMBAT";

    public VanishedClickGuiScreen() {
        super(Component.literal("Vanished Client"));
    }

    @Override
    protected void init() {
        int center = this.width / 2;
        int left = center - 190;
        int top = this.height / 2 - 130;

        addRenderableWidget(Button.builder(Component.literal("COMBAT"), b -> {
            activeTab = "COMBAT"; rebuildWidgets();
        }).bounds(left + 18, top + 54, 92, 22).build());
        addRenderableWidget(Button.builder(Component.literal("VISUALS"), b -> {
            activeTab = "VISUALS"; rebuildWidgets();
        }).bounds(left + 116, top + 54, 92, 22).build());
        addRenderableWidget(Button.builder(Component.literal("PLAYER"), b -> {
            activeTab = "PLAYER"; rebuildWidgets();
        }).bounds(left + 214, top + 54, 132, 22).build());

        if (activeTab.equals("COMBAT")) {
            addRenderableWidget(moduleButton("PvP HUD", ClientFeatures.pvpHud, () -> ClientFeatures.pvpHud = !ClientFeatures.pvpHud)
                .bounds(left + 26, top + 104, 330, 30).build());
            addRenderableWidget(moduleButton("CPS Counter", ClientFeatures.cpsCounter, () -> ClientFeatures.cpsCounter = !ClientFeatures.cpsCounter)
                .bounds(left + 26, top + 144, 330, 30).build());
        } else if (activeTab.equals("VISUALS")) {
            addRenderableWidget(moduleButton("Custom Crosshair", ClientFeatures.crosshair, () -> ClientFeatures.crosshair = !ClientFeatures.crosshair)
                .bounds(left + 26, top + 104, 330, 30).build());
        } else {
            addRenderableWidget(moduleButton("Armor HUD", ClientFeatures.armorHud, () -> ClientFeatures.armorHud = !ClientFeatures.armorHud)
                .bounds(left + 26, top + 104, 330, 30).build());
        }

        addRenderableWidget(Button.builder(Component.literal("CLOSE  •  RIGHT SHIFT"), b -> onClose())
            .bounds(center - 90, top + 260, 180, 24).build());
    }

    private Button.Builder moduleButton(String name, boolean enabled, Runnable action) {
        return Button.builder(Component.literal(name + "                                      " + (enabled ? "ON" : "OFF")), b -> {
            action.run();
            rebuildWidgets();
        });
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor graphics, int mouseX, int mouseY, float partialTick) {
        int center = this.width / 2;
        int left = center - 190;
        int top = this.height / 2 - 130;
        graphics.fill(0, 0, this.width, this.height, 0x9906000D);
        graphics.fill(left, top, left + 380, top + 300, PANEL);
        graphics.fill(left, top, left + 380, top + 3, PURPLE);
        graphics.text(font, "VANISHED CLIENT", left + 20, top + 17, 0xFFFFFFFF, false);
        graphics.text(font, "CLICK GUI  /  RIGHT SHIFT", left + 20, top + 34, MUTED, false);
        graphics.text(font, activeTab + " MODULES", left + 24, top + 88, PURPLE, false);
        super.extractRenderState(graphics, mouseX, mouseY, partialTick);
        String footer = "Client-side modules - No server installation required";
        graphics.text(font, footer, center - font.width(footer) / 2, top + 287, MUTED, false);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
